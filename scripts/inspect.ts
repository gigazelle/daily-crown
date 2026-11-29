// Live status of every server the bot is set up in, read-only:
// channel and polling health, each game's schedule and results so far,
// recent summary runs, and whether the bot can hand out each crown role.
//   npm run inspect              -> live (remote) database
//   npm run inspect -- --local   -> local dev database
// Reads D1 through Wrangler (credentials from .env) and Discord with the bot
// token from .dev.vars. Without a token it skips the Discord checks.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { type BotGuildAccess, computeBotAccess, crownRoleWarning } from "../src/discord/permissions.ts";
import { DiscordClient } from "../src/discord/rest.ts";
import { definitionFor } from "../src/games/registry.ts";
import { currentOpenPeriod } from "../src/time/schedule.ts";
import { optionalSetting } from "./env.ts";

const root = path.resolve(import.meta.dirname, "..");
const local = process.argv.includes("--local");
const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

interface GuildRow { guild_id: string; channel_id: string; cross_server: number }
interface CursorRow { channel_id: string; guild_id: string; last_polled_at: number | null; failures: number; last_error: string | null }
interface GameRow { guild_id: string; game_key: string; kind: string; spec_json: string | null; reset_time: string; timezone: string; role_id: string | null; enabled: number }
interface RunRow { guild_id: string; game_key: string; period: string; status: string; puzzle_id: string | null; message_id: string | null; warning: string | null; updated_at: number }
interface SightingRow { guild_id: string; game_key: string; posted_at: number }
interface CrownRow { guild_id: string; game_key: string; n: number }

/** Runs read-only SQL through Wrangler and returns one result set per statement. */
function query(sql: string): unknown[][] {
  const wrangler = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");
  let out: string;
  try {
    out = execFileSync(
      process.execPath,
      [wrangler, "d1", "execute", "daily-crown", local ? "--local" : "--remote", "--json", "--command", sql],
      { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    console.error("Couldn't query D1:\n" + (err.stdout || err.stderr || String(e)));
    process.exit(1);
  }
  return (JSON.parse(out) as { results: unknown[] }[]).map((r) => r.results);
}

function ago(ms: number | null): string {
  if (ms === null) return "never";
  const m = Math.round((now - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`;
}

function until(ms: number): string {
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? `in ${m}m` : `in ${Math.floor(m / 60)}h ${m % 60}m`;
}

const [guilds, cursors, games, runs, sightings, crowns] = query(
  [
    "SELECT guild_id, channel_id, cross_server FROM guilds ORDER BY created_at",
    "SELECT channel_id, guild_id, last_polled_at, failures, last_error FROM channel_cursors",
    "SELECT guild_id, game_key, kind, spec_json, reset_time, timezone, role_id, enabled FROM games ORDER BY game_key",
    `SELECT guild_id, game_key, period, status, puzzle_id, message_id, warning, updated_at FROM runs WHERE created_at > ${now - 3 * DAY} ORDER BY period DESC, game_key`,
    `SELECT guild_id, game_key, posted_at FROM sightings WHERE posted_at > ${now - 2 * DAY}`,
    "SELECT guild_id, game_key, COUNT(*) AS n FROM crowns GROUP BY guild_id, game_key",
  ].join("; "),
) as [GuildRow[], CursorRow[], GameRow[], RunRow[], SightingRow[], CrownRow[]];

const token = optionalSetting("DISCORD_BOT_TOKEN");
const appId = optionalSetting("DISCORD_APPLICATION_ID");
const discord = token ? new DiscordClient({ token, budget: 1000 }) : null;
const problems: string[] = [];

console.log(`Daily Crown · ${local ? "local" : "live"} database · ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC`);
if (!discord || !appId) console.log("(No DISCORD_BOT_TOKEN / DISCORD_APPLICATION_ID in .dev.vars: skipping Discord checks.)");
if (guilds.length === 0) console.log("\nNo servers are set up yet. Run /crown-config channel in a server.");

for (const g of guilds) {
  let guildName = "";
  let channelName = "";
  let access: BotGuildAccess | null = null;
  let roleNames = new Map<string, string>();

  if (discord && appId) {
    const [guild, channel, roles, member] = await Promise.allSettled([
      discord.request<{ name: string }>("GET", `/guilds/${g.guild_id}`),
      discord.request<{ name: string }>("GET", `/channels/${g.channel_id}`),
      discord.getGuildRoles(g.guild_id),
      discord.getGuildMember(g.guild_id, appId),
    ]);
    if (guild.status === "fulfilled") guildName = ` "${guild.value.name}"`;
    if (channel.status === "fulfilled") channelName = `#${channel.value.name} `;
    else problems.push(`Server ${g.guild_id}: the bot can't see its channel (deleted, or the bot lost access).`);
    if (member.status === "rejected") problems.push(`Server ${g.guild_id}: the bot isn't a member anymore.`);
    if (roles.status === "fulfilled") {
      roleNames = new Map(roles.value.map((r) => [r.id, r.name]));
      if (member.status === "fulfilled") access = computeBotAccess(g.guild_id, roles.value, member.value);
    }
  }

  console.log(`\nServer${guildName} (${g.guild_id})${g.cross_server ? " · cross-server on" : ""}`);

  const cursor = cursors.find((c) => c.channel_id === g.channel_id);
  let health = cursor ? `last polled ${ago(cursor.last_polled_at)}` : "no poll cursor";
  if (cursor && cursor.failures >= 10) {
    health += `, PAUSED after ${cursor.failures} failures: ${cursor.last_error}`;
    problems.push(`Server ${g.guild_id}: polling is paused. Fix access, then run /crown-config channel again.`);
  } else if (cursor && cursor.failures > 0) {
    health += `, ${cursor.failures} failure(s): ${cursor.last_error}`;
  }
  if (cursor && cursor.last_polled_at !== null && now - cursor.last_polled_at > 45 * 60 * 1000) {
    problems.push(`Server ${g.guild_id}: no poll in ${ago(cursor.last_polled_at)}; the cron or queue may be stuck.`);
  }
  console.log(`  Channel ${channelName}(${g.channel_id}): ${health}`);
  if (access) console.log(`  Bot: Manage Roles ${access.manageRoles ? "✓" : "✗"}, top role "${access.topRoleName ?? "none"}"`);

  const guildGames = games.filter((x) => x.guild_id === g.guild_id);
  console.log(guildGames.length ? "  Games:" : "  Games: none yet (/crown-config game add)");
  for (const game of guildGames) {
    const name = definitionFor(game)?.name ?? game.game_key;
    const open = currentOpenPeriod(now, game.reset_time, game.timezone);
    const today = sightings.filter(
      (s) => s.guild_id === g.guild_id && s.game_key === game.game_key && s.posted_at >= open.startMs,
    ).length;
    let crown = "no crown role";
    if (game.role_id) {
      const holders = crowns.find((c) => c.guild_id === g.guild_id && c.game_key === game.game_key)?.n ?? 0;
      const warning = access ? crownRoleWarning(access, game.role_id) : null;
      crown = `crown @${roleNames.get(game.role_id) ?? game.role_id} ${warning ? "✗" : access ? "✓" : "?"}, ${holders} holder(s)`;
      if (warning) problems.push(`Server ${g.guild_id}, ${name}: ${warning.replace(/\*\*/g, "")}`);
    }
    console.log(
      `    ${name.padEnd(12)} ${`${game.reset_time} ${game.timezone}`.padEnd(24)} summary ${until(open.endMs).padEnd(11)} ` +
        `${String(today).padStart(3)} result(s) so far · ${crown}${game.enabled ? "" : " · DISABLED"}`,
    );
  }

  const guildRuns = runs.filter((r) => r.guild_id === g.guild_id);
  if (guildRuns.length) console.log("  Recent summaries:");
  for (const run of guildRuns) {
    const game = guildGames.find((x) => x.game_key === run.game_key);
    const def = game ? definitionFor(game) : null;
    const puzzle = run.puzzle_id ? `${def?.name ?? run.game_key} ${def?.formatPuzzle(run.puzzle_id) ?? run.puzzle_id}`.trim() : def?.name ?? run.game_key;
    const outcome =
      run.status !== "done" ? `${run.status.toUpperCase()} (updated ${ago(run.updated_at)})`
      : run.message_id ? "posted"
      : "nobody played";
    console.log(`    ${run.period}  ${puzzle.padEnd(22)} ${outcome}${run.warning ? ` · ⚠️ ${run.warning}` : ""}`);
    if (run.status !== "done" && now - run.updated_at > 30 * 60 * 1000) {
      problems.push(`Server ${g.guild_id}: the ${run.period} ${puzzle} summary is stuck (${run.status}).`);
    }
  }
}

console.log(problems.length ? `\n${problems.length} problem(s):\n${problems.map((p) => `  • ${p}`).join("\n")}` : "\nNo problems found.");
