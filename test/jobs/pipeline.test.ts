import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { type GameRow, setGuildChannel, upsertGame } from "../../src/db/queries";
import { dispatch } from "../../src/jobs/dispatcher";
import { pollChannels } from "../../src/jobs/poll";
import { summarize } from "../../src/jobs/summarize";
import type { JobMessage, SummarizeJob } from "../../src/jobs/types";
import { FakeDiscord, message } from "../helpers/fake-discord";

const db = env.DB;
const GUILD = "100";
const CHANNEL = "200";
const ROLE = "300";
const [ALICE, BOB, CAROL, DAVE, ERIN, FRANK] = ["1", "2", "3", "4", "5", "6"];

const t = (iso: string) => Date.parse(iso);
// Reset is 00:00 America/New_York = 05:00Z in November.
const ADDED_AT = t("2026-11-27T12:00:00Z");

async function setup(overrides: Partial<GameRow> = {}) {
  await setGuildChannel(db, GUILD, CHANNEL, ADDED_AT);
  await upsertGame(
    db,
    {
      guild_id: GUILD,
      game_key: "wordle",
      kind: "preset",
      spec_json: null,
      reset_time: "00:00",
      timezone: "America/New_York",
      role_id: ROLE,
      enabled: 1,
      created_at: ADDED_AT,
      ...overrides,
    },
    ADDED_AT,
  );
}

async function runDispatch(nowMs: number): Promise<JobMessage[]> {
  const jobs: JobMessage[] = [];
  await dispatch(db, async (batch) => void jobs.push(...batch), nowMs);
  return jobs;
}

const summaryJobs = (jobs: JobMessage[]) => jobs.filter((j): j is SummarizeJob => j.type === "summarize");

let discord: FakeDiscord;
beforeEach(async () => {
  discord = new FakeDiscord();
  // Tests share one D1 per file; start each from a clean slate.
  for (const table of ["guilds", "games", "channel_cursors", "results", "sightings", "memberships", "users", "crowns", "runs"]) {
    await db.exec(`DELETE FROM ${table}`);
  }
});

describe("ingestion", () => {
  it("polls registered channels and stores results, sightings and memberships", async () => {
    await setup();
    discord.add(
      CHANNEL,
      message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: "Wordle 1,234 3/6\n\n🟩🟩🟩🟩🟩" }),
      message({ at: "2026-11-27T13:05:00Z", userId: BOB, content: "gm, rough one today" }),
      message({ at: "2026-11-27T13:10:00Z", userId: CAROL, content: "Wordle 1,234 3/6", bot: true }),
      message({ at: "2026-11-27T13:20:00Z", userId: ALICE, content: "Wordle 1,234 2/6 (replayed)" }),
    );

    const jobs = await runDispatch(t("2026-11-27T13:30:00Z"));
    expect(jobs).toEqual([{ type: "poll", channelIds: [CHANNEL] }]);

    const outcome = await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-27T13:30:00Z"));
    expect(outcome).toMatchObject({ channelsPolled: 1, messagesSeen: 4, resultsParsed: 2 });

    const results = await db.prepare("SELECT user_id, puzzle_id, display FROM results").all();
    // First post wins; the bot's message is ignored.
    expect(results.results).toEqual([{ user_id: ALICE, puzzle_id: "1234", display: "3/6" }]);
    const members = await db.prepare("SELECT user_id, guild_id FROM memberships").all();
    expect(members.results).toEqual([{ user_id: ALICE, guild_id: GUILD }]);

    // Polling again sees nothing new.
    const again = await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-27T13:45:00Z"));
    expect(again.messagesSeen).toBe(0);
  });

  it("pages through busy channels", async () => {
    await setup();
    const start = t("2026-11-27T13:00:00Z");
    for (let i = 0; i < 250; i++) discord.add(CHANNEL, message({ at: start + i * 1000, userId: String(1000 + i), content: "Wordle 1,234 4/6" }));
    const outcome = await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-27T14:00:00Z"));
    expect(outcome).toMatchObject({ messagesSeen: 250, resultsParsed: 250 });
    expect(discord.calls).toBe(3);
  });

  it("records failures and pauses polling a broken channel", async () => {
    await setup();
    discord.brokenChannels.add(CHANNEL);
    for (let i = 0; i < 10; i++) await pollChannels(db, discord.client(), [CHANNEL], ADDED_AT + i);
    const cursor = await db.prepare("SELECT failures, last_error FROM channel_cursors").first<{ failures: number; last_error: string }>();
    expect(cursor?.failures).toBe(10);
    expect(cursor?.last_error).toMatch(/403/);
    expect(await runDispatch(t("2026-11-27T20:00:00Z"))).toEqual([]);
  });

  it("stops at the subrequest budget and resumes next time", async () => {
    await setup();
    const start = t("2026-11-27T13:00:00Z");
    for (let i = 0; i < 150; i++) discord.add(CHANNEL, message({ at: start + i * 1000, userId: String(1000 + i), content: "Wordle 1,234 4/6" }));
    const first = await pollChannels(db, discord.client(1), [CHANNEL], t("2026-11-27T14:00:00Z"));
    expect(first).toMatchObject({ messagesSeen: 100, stoppedEarly: true });
    const second = await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-27T14:15:00Z"));
    expect(second.messagesSeen).toBe(50);
  });
});

describe("daily summaries", () => {
  it("summarizes the day, crowns the winner and never double-posts", async () => {
    await setup();
    discord.add(
      CHANNEL,
      message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: "Wordle 1,234 3/6" }),
      message({ at: "2026-11-27T14:00:00Z", userId: BOB, content: "Wordle 1,234 4/6*" }),
      message({ at: "2026-11-27T15:00:00Z", userId: CAROL, content: "Wordle 1,234 X/6" }),
      // Someone a timezone ahead already playing tomorrow's puzzle.
      message({ at: "2026-11-27T16:00:00Z", userId: ERIN, content: "Wordle 1,235 5/6" }),
    );
    await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-27T16:30:00Z"));

    // The period that closed before the game was added isn't summarized.
    expect(summaryJobs(await runDispatch(t("2026-11-27T20:00:00Z")))).toEqual([]);

    // Posted after the last regular poll but before the reset: the summary's catch-up poll finds it.
    discord.add(CHANNEL, message({ at: "2026-11-28T04:58:00Z", userId: DAVE, content: "Wordle 1,234 3/6" }));

    const reset = t("2026-11-28T05:00:00Z");
    const jobs = summaryJobs(await runDispatch(reset));
    expect(jobs).toEqual([{ type: "summarize", guildId: GUILD, gameKey: "wordle", period: "2026-11-28" }]);
    expect(summaryJobs(await runDispatch(reset + 60_000))).toEqual([]); // claimed once

    expect(await summarize(db, discord.client(), jobs[0]!, reset + 30_000)).toBe("posted");
    expect(discord.posted).toHaveLength(1);
    const post = discord.posted[0]!.body;
    expect(post.allowed_mentions).toEqual({ parse: [] });
    expect(post.content).toBe(`👑 **Wordle 1,234**: the crown goes to <@${ALICE}> and <@${DAVE}>!`);
    expect(post.embeds[0].description.split("\n")).toEqual([
      `👑 <@${ALICE}> — 3/6`,
      `👑 <@${DAVE}> — 3/6`,
      `\` 3.\` <@${BOB}> — 4/6*`,
      `\` 4.\` <@${CAROL}> — X/6`,
    ]);
    expect(discord.roleCalls).toEqual([
      { method: "PUT", guildId: GUILD, userId: ALICE, roleId: ROLE },
      { method: "PUT", guildId: GUILD, userId: DAVE, roleId: ROLE },
    ]);

    // A duplicate delivery does nothing.
    expect(await summarize(db, discord.client(), jobs[0]!, reset + 90_000)).toBe("skipped");
    expect(discord.posted).toHaveLength(1);

    // Next day: Bob wins puzzle 1,235. Erin's early post (yesterday) still counts for it.
    discord.add(CHANNEL, message({ at: "2026-11-28T15:00:00Z", userId: BOB, content: "Wordle 1,235 2/6" }));
    const nextReset = t("2026-11-29T05:00:00Z");
    const [next] = summaryJobs(await runDispatch(nextReset));
    expect(await summarize(db, discord.client(), next!, nextReset + 30_000)).toBe("posted");
    expect(discord.posted[1]!.body.embeds[0].description.split("\n")).toEqual([
      `👑 <@${BOB}> — 2/6`,
      `\` 2.\` <@${ERIN}> — 5/6`,
    ]);
    expect(discord.roleCalls.slice(2)).toEqual([
      { method: "DELETE", guildId: GUILD, userId: ALICE, roleId: ROLE },
      { method: "DELETE", guildId: GUILD, userId: DAVE, roleId: ROLE },
      { method: "PUT", guildId: GUILD, userId: BOB, roleId: ROLE },
    ]);

    // A day nobody plays: no post, and the crown comes off.
    const quietReset = t("2026-11-30T05:00:00Z");
    const [quiet] = summaryJobs(await runDispatch(quietReset));
    expect(await summarize(db, discord.client(), quiet!, quietReset + 30_000)).toBe("nobody-played");
    expect(discord.posted).toHaveLength(2);
    expect(discord.roleCalls.at(-1)).toEqual({ method: "DELETE", guildId: GUILD, userId: BOB, roleId: ROLE });
  });

  it("keys RNGdle rolls (no puzzle number) to the server's day and ranks the highest EP first", async () => {
    await setup({ game_key: "rngdle", role_id: null });
    const roll = (n: number, tier: string, ep: string) => `RNGdle 🎲 ${n}

${tier}

🟩 🌌 Meaning of Life

${ep} EP
https://rngdle.com/`;
    discord.add(
      CHANNEL,
      message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: roll(512642, "⬜ COMMON", "4,111") }),
      message({ at: "2026-11-27T22:00:00Z", userId: BOB, content: roll(42, "🟪 EPIC", "61,204") }),
      // 23:59 New York time on Nov 27: still the same day.
      message({ at: "2026-11-28T04:59:00Z", userId: CAROL, content: roll(999, "🟩 UNCOMMON", "9,870") }),
      // 00:01 on Nov 28: tomorrow's roll, not part of this summary.
      message({ at: "2026-11-28T05:01:00Z", userId: DAVE, content: roll(7, "🟥 MYTHIC", "250,000") }),
    );
    await pollChannels(db, discord.client(), [CHANNEL], t("2026-11-28T05:02:00Z"));

    const ids = await db.prepare("SELECT user_id, puzzle_id FROM results ORDER BY user_id").all();
    expect(ids.results).toEqual([
      { user_id: ALICE, puzzle_id: "2026-11-28" },
      { user_id: BOB, puzzle_id: "2026-11-28" },
      { user_id: CAROL, puzzle_id: "2026-11-28" },
      { user_id: DAVE, puzzle_id: "2026-11-29" },
    ]);

    const reset = t("2026-11-28T05:00:00Z");
    const [job] = summaryJobs(await runDispatch(reset));
    expect(await summarize(db, discord.client(), job!, reset + 180_000)).toBe("posted");
    const post = discord.posted[0]!.body;
    expect(post.content).toBe(`👑 **RNGdle**: the crown goes to <@${BOB}>!`);
    expect(post.embeds[0].title).toBe("RNGdle results");
    expect(post.embeds[0].description.split("\n")).toEqual([
      `👑 <@${BOB}> — 🎲 42 🟪 61,204 EP`,
      `\` 2.\` <@${CAROL}> — 🎲 999 🟩 9,870 EP`,
      `\` 3.\` <@${ALICE}> — 🎲 512642 ⬜ 4,111 EP`,
    ]);
  });

  it("only shows results pasted in this server", async () => {
    await setup();
    await setGuildChannel(db, "999", "998", ADDED_AT);
    await upsertGame(db, { guild_id: "999", game_key: "wordle", kind: "preset", spec_json: null, reset_time: "00:00", timezone: "America/New_York", role_id: null, enabled: 1, created_at: ADDED_AT }, ADDED_AT);
    discord.add(CHANNEL, message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: "Wordle 1,234 3/6" }));
    discord.add("998", message({ at: "2026-11-27T13:00:00Z", userId: FRANK, content: "Wordle 1,234 2/6" }));
    await pollChannels(db, discord.client(), [CHANNEL, "998"], t("2026-11-27T14:00:00Z"));

    const reset = t("2026-11-28T05:00:00Z");
    const jobs = summaryJobs(await runDispatch(reset));
    for (const job of jobs) await summarize(db, discord.client(), job, reset + 1000);
    const byChannel = Object.fromEntries(discord.posted.map((p) => [p.channelId, p.body.embeds[0].description]));
    expect(byChannel[CHANNEL]).toBe(`👑 <@${ALICE}> — 3/6`);
    expect(byChannel["998"]).toBe(`👑 <@${FRANK}> — 2/6`);
  });

  it("warns in the summary when the crown role can't be assigned", async () => {
    await setup();
    discord.add(CHANNEL, message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: "Wordle 1,234 3/6" }));
    discord.roleError = { status: 403, code: 50013 };
    const reset = t("2026-11-28T05:00:00Z");
    const [job] = summaryJobs(await runDispatch(reset));
    expect(await summarize(db, discord.client(), job!, reset + 1000)).toBe("posted");
    expect(discord.posted[0]!.body.content).toContain("⚠️ I couldn't update <@&300>");
  });

  it("skips crown work when no role is configured", async () => {
    await setup({ role_id: null });
    discord.add(CHANNEL, message({ at: "2026-11-27T13:00:00Z", userId: ALICE, content: "Wordle 1,234 3/6" }));
    const reset = t("2026-11-28T05:00:00Z");
    const [job] = summaryJobs(await runDispatch(reset));
    await summarize(db, discord.client(), job!, reset + 1000);
    expect(discord.posted).toHaveLength(1);
    expect(discord.roleCalls).toEqual([]);
  });

  it("re-enqueues a run that was claimed but never finished", async () => {
    await setup();
    const reset = t("2026-11-28T05:00:00Z");
    expect(summaryJobs(await runDispatch(reset))).toHaveLength(1); // claimed, then "lost"
    expect(summaryJobs(await runDispatch(reset + 15 * 60_000))).toHaveLength(0); // too soon
    expect(summaryJobs(await runDispatch(reset + 45 * 60_000))).toHaveLength(1); // stale: retried
  });
});
