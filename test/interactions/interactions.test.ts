import { env } from "cloudflare:workers";
import type { APIInteraction } from "discord-api-types/v10";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import worker from "../../src";
import { COMMANDS } from "../../src/discord/commands";
import { verifySignature } from "../../src/discord/verify";
import type { AppEnv } from "../../src/env";
import { handleInteraction, matchTimeZones } from "../../src/interactions/router";
import { FakeDiscord } from "../helpers/fake-discord";

const db = env.DB;
const GUILD = "100";
const CHANNEL = "200";
const NOW = Date.parse("2026-11-27T12:00:00Z");
const MANAGE_ROLES = 1n << 28n;
/** Channel-scoped: View, Send, Embed Links, Read History. No bit 28 ("Manage Permissions" in a channel). */
const CHANNEL_PERMS = (1n << 10n | 1n << 11n | 1n << 14n | 1n << 16n).toString();
const ALL_PERMS = (BigInt(CHANNEL_PERMS) | MANAGE_ROLES).toString();

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

let keys: CryptoKeyPair;
let publicKeyHex: string;
beforeAll(async () => {
  keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  publicKeyHex = toHex((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
});

async function sign(body: string, timestamp = "1700000000") {
  const sig = await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + body));
  return { "X-Signature-Ed25519": toHex(sig), "X-Signature-Timestamp": timestamp };
}

/** A chat-input command interaction, with options nested by subcommand path. */
function command(path: string[], options: { name: string; type: number; value: unknown; focused?: boolean }[] = [], extra: object = {}) {
  let opts: unknown[] = options;
  for (let i = path.length - 1; i >= 1; i--) {
    opts = [{ name: path[i], type: i === path.length - 1 ? 1 : 2, options: opts }];
  }
  return {
    id: "1",
    application_id: "app",
    type: 2,
    token: "tok",
    version: 1,
    guild_id: GUILD,
    channel: { id: CHANNEL, type: 0 },
    channel_id: CHANNEL,
    app_permissions: ALL_PERMS,
    member: { user: { id: "42", username: "admin" }, permissions: "8" },
    data: { id: "c", name: path[0], type: 1, options: opts, resolved: {} },
    ...extra,
  } as unknown as APIInteraction;
}

const str = (name: string, value: string, focused = false) => ({ name, type: 3, value, focused });
let discord: FakeDiscord;
const reply = async (i: APIInteraction) =>
  (await handleInteraction(db, i, NOW, discord.client())) as { type: number; data: any };

beforeEach(async () => {
  // The bot (user id = application id "app") holds "Daily Crown" at position 5, with Manage Roles.
  discord = new FakeDiscord();
  discord.roles = [
    { id: GUILD, name: "@everyone", position: 0, permissions: "0", managed: false },
    { id: "900", name: "Daily Crown", position: 5, permissions: MANAGE_ROLES.toString(), managed: true },
    { id: "300", name: "Wordle Champ", position: 2, permissions: "0", managed: false },
    { id: "301", name: "Moderators", position: 8, permissions: "0", managed: false },
  ];
  discord.members.set("app", { roles: ["900"] });
  for (const table of ["guilds", "games", "channel_cursors", "results", "sightings", "runs", "crowns"]) {
    await db.exec(`DELETE FROM ${table}`);
  }
});

describe("signature verification", () => {
  it("accepts a valid signature and rejects tampering", async () => {
    const body = '{"type":1}';
    const headers = await sign(body);
    expect(await verifySignature(publicKeyHex, headers["X-Signature-Ed25519"], headers["X-Signature-Timestamp"], body)).toBe(true);
    expect(await verifySignature(publicKeyHex, headers["X-Signature-Ed25519"], headers["X-Signature-Timestamp"], '{"type":2}')).toBe(false);
    expect(await verifySignature(publicKeyHex, null, "1", body)).toBe(false);
    expect(await verifySignature(publicKeyHex, "zz", "1", body)).toBe(false);
  });

  it("answers Discord's PING through the HTTP handler and 401s unsigned requests", async () => {
    const testEnv = { ...env, DISCORD_PUBLIC_KEY: publicKeyHex } as unknown as AppEnv;
    const body = JSON.stringify({ type: 1, id: "1", application_id: "a", token: "t", version: 1 });
    const ok = await worker.fetch!(
      new Request("https://bot.example/interactions", { method: "POST", body, headers: await sign(body) }) as any,
      testEnv,
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ type: 1 });

    const bad = await worker.fetch!(
      new Request("https://bot.example/interactions", { method: "POST", body }) as any,
      testEnv,
    );
    expect(bad.status).toBe(401);
  });
});

describe("configuration commands", () => {
  it("refuses a channel where the bot lacks permissions", async () => {
    const r = await reply(command(["crown-config", "channel"], [], { app_permissions: (1n << 10n).toString() }));
    expect(r.data.content).toMatch(/missing \*\*Read Message History, Send Messages, Embed Links\*\*/);
    expect(await db.prepare("SELECT * FROM guilds").first()).toBeNull();
  });

  it("sets up the channel, adds a game and lists it", async () => {
    const setup = await reply(command(["crown-config", "channel"]));
    expect(setup.data.content).toMatch(/✅/);
    expect(setup.data.flags).toBe(64);

    const add = await reply(
      command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", "0:00"), str("timezone", "America/New_York"), { name: "role", type: 8, value: "300" }]),
    );
    expect(add.data.content).toBe(
      "✅ Tracking **Wordle**: summary daily at **00:00** America/New_York (posts within 15 minutes), crowning <@&300>.",
    );

    const list = await reply(command(["crown-config", "game", "list"]));
    expect(list.data.content).toContain(`<#${CHANNEL}>`);
    expect(list.data.content).toContain("**Wordle**");
  });

  it("doesn't warn about Manage Roles when only the channel denies 'Manage Permissions'", async () => {
    // A category denying @everyone "Manage Permissions" clears bit 28 from app_permissions,
    // but the bot's server-wide Manage Roles (what crowns need) is intact.
    const r = await reply(command(["crown-config", "channel"], [], { app_permissions: CHANNEL_PERMS }));
    expect(r.data.content).toMatch(/✅/);
    expect(r.data.content).not.toMatch(/Manage Roles/);
  });

  it("warns when the bot lacks Manage Roles server-wide", async () => {
    discord.roles[1]!.permissions = "0";
    const r = await reply(command(["crown-config", "channel"]));
    expect(r.data.content).toContain("I don't have **Manage Roles** in this server");
  });

  it("stays quiet if Discord can't be asked", async () => {
    discord.members.clear();
    const r = await reply(command(["crown-config", "channel"]));
    expect(r.data.content).toMatch(/✅/);
    expect(r.data.content).not.toMatch(/Manage Roles/);
  });

  it("warns when a crown role sits above the bot's role, but still saves the game", async () => {
    await reply(command(["crown-config", "channel"]));
    const add = (roleId: string) =>
      reply(
        command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", "00:00"), str("timezone", "UTC"), { name: "role", type: 8, value: roleId }]),
      );
    expect((await add("300")).data.content).not.toContain("⚠️");
    const above = await add("301");
    expect(above.data.content).toContain("✅ Updated **Wordle**");
    expect(above.data.content).toContain("⚠️ I can't hand out <@&301> yet: drag my **Daily Crown** role above it");
  });

  it("validates game options", async () => {
    await reply(command(["crown-config", "channel"]));
    const add = (time: string, tz: string) =>
      reply(command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", time), str("timezone", tz)]));
    expect((await add("00:10", "UTC")).data.content).toMatch(/15-minute mark/);
    expect((await add("00:00", "Mars/Base")).data.content).toMatch(/isn't a timezone/);
    expect((await reply(command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", "00:00"), str("timezone", "UTC"), { name: "role", type: 8, value: GUILD }]))).data.content).toMatch(/@everyone/);
  });

  it("requires the channel before games", async () => {
    const r = await reply(command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", "00:00"), str("timezone", "UTC")]));
    expect(r.data.content).toMatch(/crown-config channel/);
  });

  it("creates a custom game through the form", async () => {
    await reply(command(["crown-config", "channel"]));
    const form = await reply(
      command(["crown-config", "game", "custom"], [str("scoring", "int"), str("direction", "asc"), str("time", "21:30"), str("timezone", "Europe/London")]),
    );
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe("cg|int|asc|21:30|Europe/London|");

    const field = (custom_id: string, value: string) => ({ type: 1, components: [{ type: 4, custom_id, value }] });
    const submit = await reply({
      id: "2", application_id: "app", type: 5, token: "t", version: 1, guild_id: GUILD,
      channel: { id: CHANNEL, type: 0 },
      member: { user: { id: "42" }, permissions: "8" },
      data: {
        custom_id: form.data.custom_id,
        components: [
          field("name", "Bandle"),
          field("regex", "Bandle #(?<puzzle>\\d+) (?<score>\\d|x)/6"),
          field("sample", "Bandle #640 3/6\n🟥🟥🟩⬜⬜⬜"),
          field("fail", "x"),
          field("count", ""),
        ],
      },
    } as unknown as APIInteraction);
    expect(submit.data.content).toContain("✅ Tracking **Bandle**");
    expect(submit.data.content).toContain("puzzle `640`, score **3**");
    const row = await db.prepare("SELECT game_key, kind, reset_time FROM games").first();
    expect(row).toEqual({ game_key: `custom:${GUILD}:bandle`, kind: "custom", reset_time: "21:30" });
  });
});

describe("public commands", () => {
  it("pings", async () => {
    expect((await reply(command(["crown", "ping"]))).data.content).toMatch(/Pong/);
  });

  it("tests a pasted share through the form", async () => {
    const form = await reply(command(["crown", "test"]));
    expect(form.type).toBe(9);
    const submit = await reply({
      id: "3", application_id: "app", type: 5, token: "t", version: 1, guild_id: GUILD,
      channel: { id: CHANNEL, type: 0 },
      member: { user: { id: "42" }, permissions: "0" },
      data: { custom_id: "test", components: [{ type: 1, components: [{ type: 4, custom_id: "text", value: "Wordle 1,234 4/6*" }] }] },
    } as unknown as APIInteraction);
    expect(submit.data.content).toContain("**Wordle 1,234**: 4/6*");
  });

  it("shows standings so far", async () => {
    await reply(command(["crown-config", "channel"]));
    await reply(command(["crown-config", "game", "add"], [str("preset", "wordle"), str("time", "00:00"), str("timezone", "America/New_York")]));
    const empty = await reply(command(["crown", "standings"], [str("game", "wordle")]));
    expect(empty.data.content).toMatch(/No \*\*Wordle\*\* results yet/);

    await db.batch([
      db.prepare("INSERT INTO results VALUES ('7', 'wordle', '1234', 3, 0, '3/6', 'm1', ?)").bind(NOW - 1000),
      db.prepare("INSERT INTO sightings VALUES ('7', 'wordle', '1234', ?, 'm1', ?)").bind(GUILD, NOW - 1000),
    ]);
    const some = await reply(command(["crown", "standings"], [str("game", "wordle")]));
    expect(some.data.content).toContain("**Wordle 1,234**, so far");
    expect(some.data.content).toContain("👑 <@7> — 3/6");
  });
});

describe("autocomplete", () => {
  it("suggests timezones", async () => {
    expect(matchTimeZones("new york")).toContain("America/New_York");
    expect(matchTimeZones("")).toContain("UTC");
    const r = await reply({ ...(command(["crown-config", "game", "add"], [str("timezone", "kolk", true)]) as object), type: 4 } as APIInteraction);
    expect(r.type).toBe(8);
    expect(r.data.choices).toContainEqual({ name: "Asia/Kolkata", value: "Asia/Kolkata" });
  });
});

describe("command definitions", () => {
  it("keep admin commands behind Manage Server and everything guild-only", () => {
    const byName = Object.fromEntries(COMMANDS.map((c) => [c.name, c]));
    expect(byName["crown-config"]!.default_member_permissions).toBe("32");
    expect(byName.crown!.default_member_permissions).toBeUndefined();
    for (const c of COMMANDS) expect(c.contexts).toEqual([0]);
  });
});
