// All SQL lives here. Workers Free allows 50 D1 queries per invocation, and a
// db.batch() counts as one, so callers group their writes into batches.

import { msToSnowflake } from "../discord/snowflake";

export interface GuildRow {
  guild_id: string;
  channel_id: string;
  cross_server: number;
  created_at: number;
}

export interface GameRow {
  guild_id: string;
  game_key: string;
  kind: "preset" | "custom";
  spec_json: string | null;
  reset_time: string;
  timezone: string;
  role_id: string | null;
  enabled: number;
  created_at: number;
}

export interface CursorRow {
  channel_id: string;
  guild_id: string;
  last_message_id: string;
  last_polled_at: number | null;
  failures: number;
  last_error: string | null;
}

export interface RunRow {
  guild_id: string;
  game_key: string;
  period: string;
  status: "pending" | "done";
  puzzle_id: string | null;
  message_id: string | null;
  warning: string | null;
  lease_until: number | null;
  created_at: number;
  updated_at: number;
}

export interface VisibleResultRow {
  user_id: string;
  puzzle_id: string;
  score: number;
  failed: number;
  display: string;
  posted_at: number;
}

export interface ResultWrite {
  userId: string;
  guildId: string;
  gameKey: string;
  puzzleId: string;
  score: number;
  failed: boolean;
  display: string;
  messageId: string;
  postedAt: number;
}

/** Polling pauses for a channel after this many consecutive failures, until it's reconfigured. */
export const MAX_POLL_FAILURES = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Cursor for a newly registered channel: start from the last 24 hours. */
export function initialCursor(nowMs: number): string {
  return msToSnowflake(nowMs - DAY_MS);
}

// ---------------------------------------------------------------- guilds / games

export function getGuild(db: D1Database, guildId: string): Promise<GuildRow | null> {
  return db.prepare("SELECT * FROM guilds WHERE guild_id = ?").bind(guildId).first<GuildRow>();
}

/** Points a server at a channel and (re)starts ingestion there from the last 24 hours. */
export async function setGuildChannel(db: D1Database, guildId: string, channelId: string, nowMs: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO guilds (guild_id, channel_id, created_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (guild_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .bind(guildId, channelId, nowMs),
    db.prepare("DELETE FROM channel_cursors WHERE guild_id = ?1").bind(guildId),
    db
      .prepare("INSERT INTO channel_cursors (channel_id, guild_id, last_message_id) VALUES (?1, ?2, ?3)")
      .bind(channelId, guildId, initialCursor(nowMs)),
  ]);
}

export function listGames(db: D1Database, guildId: string): Promise<GameRow[]> {
  return db
    .prepare("SELECT * FROM games WHERE guild_id = ? ORDER BY game_key")
    .bind(guildId)
    .all<GameRow>()
    .then((r) => r.results);
}

export function getGame(db: D1Database, guildId: string, gameKey: string): Promise<GameRow | null> {
  return db.prepare("SELECT * FROM games WHERE guild_id = ? AND game_key = ?").bind(guildId, gameKey).first<GameRow>();
}

/**
 * Adds or updates a game. Also pulls the server's cursor forward to at most 24
 * hours ago, so enabling a game never triggers a deep history scan.
 */
export async function upsertGame(db: D1Database, game: GameRow, nowMs: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO games (guild_id, game_key, kind, spec_json, reset_time, timezone, role_id, enabled, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (guild_id, game_key) DO UPDATE SET
           kind = excluded.kind, spec_json = excluded.spec_json, reset_time = excluded.reset_time,
           timezone = excluded.timezone, role_id = excluded.role_id, enabled = excluded.enabled`,
      )
      .bind(
        game.guild_id,
        game.game_key,
        game.kind,
        game.spec_json,
        game.reset_time,
        game.timezone,
        game.role_id,
        game.enabled,
        game.created_at,
      ),
    db
      .prepare(
        `UPDATE channel_cursors SET last_message_id = ?2
         WHERE guild_id = ?1 AND CAST(last_message_id AS INTEGER) < CAST(?2 AS INTEGER)`,
      )
      .bind(game.guild_id, initialCursor(nowMs)),
  ]);
}

export async function deleteGame(db: D1Database, guildId: string, gameKey: string): Promise<boolean> {
  const [del] = await db.batch([
    db.prepare("DELETE FROM games WHERE guild_id = ? AND game_key = ?").bind(guildId, gameKey),
    db.prepare("DELETE FROM crowns WHERE guild_id = ? AND game_key = ?").bind(guildId, gameKey),
  ]);
  return (del?.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------- dispatcher

export interface DispatchContext {
  channels: Pick<CursorRow, "channel_id" | "guild_id">[];
  games: GameRow[];
  staleRuns: Pick<RunRow, "guild_id" | "game_key" | "period">[];
}

export async function loadDispatchContext(db: D1Database, nowMs: number): Promise<DispatchContext> {
  const [channels, games, staleRuns] = await db.batch([
    db
      .prepare(
        `SELECT c.channel_id, c.guild_id FROM channel_cursors c
         WHERE c.failures < ?1
           AND EXISTS (SELECT 1 FROM games g WHERE g.guild_id = c.guild_id AND g.enabled = 1)
         ORDER BY c.channel_id`,
      )
      .bind(MAX_POLL_FAILURES),
    db.prepare("SELECT * FROM games WHERE enabled = 1"),
    // Runs that were claimed but never finished (lost queue message, repeated failures).
    db
      .prepare(
        `SELECT guild_id, game_key, period FROM runs
         WHERE status != 'done' AND updated_at < ?1 AND created_at > ?2
           AND (lease_until IS NULL OR lease_until < ?3)`,
      )
      .bind(nowMs - 30 * 60 * 1000, nowMs - DAY_MS, nowMs),
  ]);
  return {
    channels: (channels?.results ?? []) as DispatchContext["channels"],
    games: (games?.results ?? []) as GameRow[],
    staleRuns: (staleRuns?.results ?? []) as DispatchContext["staleRuns"],
  };
}

export interface RunKey {
  guildId: string;
  gameKey: string;
  period: string;
}

/** Inserts pending runs; returns only the ones this call created (so each period is enqueued once). */
export async function claimRuns(db: D1Database, keys: RunKey[], nowMs: number): Promise<RunKey[]> {
  if (keys.length === 0) return [];
  const results = await db.batch(
    keys.map((k) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO runs (guild_id, game_key, period, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'pending', ?4, ?4)`,
        )
        .bind(k.guildId, k.gameKey, k.period, nowMs),
    ),
  );
  return keys.filter((_, i) => (results[i]?.meta.changes ?? 0) > 0);
}

export async function touchRuns(db: D1Database, keys: RunKey[], nowMs: number): Promise<void> {
  if (keys.length === 0) return;
  await db.batch(
    keys.map((k) =>
      db
        .prepare("UPDATE runs SET updated_at = ?4 WHERE guild_id = ?1 AND game_key = ?2 AND period = ?3")
        .bind(k.guildId, k.gameKey, k.period, nowMs),
    ),
  );
}

// ---------------------------------------------------------------- polling

export interface PollContext {
  cursors: CursorRow[];
  games: GameRow[];
}

export async function loadPollContext(db: D1Database, channelIds: string[]): Promise<PollContext> {
  if (channelIds.length === 0) return { cursors: [], games: [] };
  const placeholders = channelIds.map((_, i) => `?${i + 1}`).join(", ");
  const [cursors, games] = await db.batch([
    db
      .prepare(`SELECT * FROM channel_cursors WHERE channel_id IN (${placeholders})`)
      .bind(...channelIds),
    db
      .prepare(
        `SELECT g.* FROM games g
         WHERE g.enabled = 1
           AND g.guild_id IN (SELECT guild_id FROM channel_cursors WHERE channel_id IN (${placeholders}))`,
      )
      .bind(...channelIds),
  ]);
  return {
    cursors: (cursors?.results ?? []) as CursorRow[],
    games: (games?.results ?? []) as GameRow[],
  };
}

export interface CursorUpdate {
  channelId: string;
  lastMessageId: string | null; // null = no progress
  error: string | null; // non-null = this poll failed
}

/** Writes everything one poll job produced in a single batch. */
export async function recordPoll(
  db: D1Database,
  writes: ResultWrite[],
  cursors: CursorUpdate[],
  nowMs: number,
): Promise<void> {
  const stmts: D1PreparedStatement[] = [];

  for (const w of writes) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO results
             (user_id, game_key, puzzle_id, score, failed, display, first_message_id, posted_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        )
        .bind(w.userId, w.gameKey, w.puzzleId, w.score, w.failed ? 1 : 0, w.display, w.messageId, w.postedAt),
      db
        .prepare(
          `INSERT OR IGNORE INTO sightings (user_id, game_key, puzzle_id, guild_id, message_id, posted_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
        )
        .bind(w.userId, w.gameKey, w.puzzleId, w.guildId, w.messageId, w.postedAt),
    );
  }

  // One membership upsert per (user, guild), however many results they posted.
  const seen = new Map<string, { userId: string; guildId: string; at: number }>();
  for (const w of writes) {
    const key = `${w.userId}:${w.guildId}`;
    const prev = seen.get(key);
    if (!prev || prev.at < w.postedAt) seen.set(key, { userId: w.userId, guildId: w.guildId, at: w.postedAt });
  }
  for (const m of seen.values()) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO memberships (user_id, guild_id, first_seen, last_seen) VALUES (?1, ?2, ?3, ?3)
           ON CONFLICT (user_id, guild_id) DO UPDATE SET
             first_seen = min(first_seen, excluded.first_seen),
             last_seen = max(last_seen, excluded.last_seen)`,
        )
        .bind(m.userId, m.guildId, m.at),
    );
  }

  for (const c of cursors) {
    if (c.error !== null) {
      stmts.push(
        db
          .prepare(
            "UPDATE channel_cursors SET failures = failures + 1, last_error = ?2, last_polled_at = ?3 WHERE channel_id = ?1",
          )
          .bind(c.channelId, c.error.slice(0, 500), nowMs),
      );
    } else {
      // Never move a cursor backwards (a summary's catch-up poll can race a regular poll).
      stmts.push(
        db
          .prepare(
            `UPDATE channel_cursors SET
               last_message_id = CASE
                 WHEN ?2 IS NOT NULL AND CAST(?2 AS INTEGER) > CAST(last_message_id AS INTEGER) THEN ?2
                 ELSE last_message_id END,
               last_polled_at = ?3, failures = 0, last_error = NULL
             WHERE channel_id = ?1`,
          )
          .bind(c.channelId, c.lastMessageId, nowMs),
      );
    }
  }

  if (stmts.length > 0) await db.batch(stmts);
}

// ---------------------------------------------------------------- summaries

export interface SummarizeContext {
  run: RunRow | null;
  guild: GuildRow | null;
  game: GameRow | null;
}

export async function loadSummarizeContext(db: D1Database, key: RunKey): Promise<SummarizeContext> {
  const [run, guild, game] = await db.batch([
    db
      .prepare("SELECT * FROM runs WHERE guild_id = ?1 AND game_key = ?2 AND period = ?3")
      .bind(key.guildId, key.gameKey, key.period),
    db.prepare("SELECT * FROM guilds WHERE guild_id = ?1").bind(key.guildId),
    db.prepare("SELECT * FROM games WHERE guild_id = ?1 AND game_key = ?2").bind(key.guildId, key.gameKey),
  ]);
  return {
    run: (run?.results[0] as RunRow | undefined) ?? null,
    guild: (guild?.results[0] as GuildRow | undefined) ?? null,
    game: (game?.results[0] as GameRow | undefined) ?? null,
  };
}

export interface PuzzleCount {
  puzzle_id: string;
  n: number;
}

/**
 * How many players posted each puzzle in this server during a window, leaving out
 * puzzles an earlier period already summarized (late posts can't re-open a puzzle).
 */
export async function puzzleCountsInWindow(
  db: D1Database,
  guildId: string,
  gameKey: string,
  startMs: number,
  endMs: number,
  currentPeriod: string,
): Promise<PuzzleCount[]> {
  const res = await db
    .prepare(
      `SELECT s.puzzle_id, COUNT(*) AS n FROM sightings s
       WHERE s.guild_id = ?1 AND s.game_key = ?2 AND s.posted_at >= ?3 AND s.posted_at < ?4
         AND NOT EXISTS (
           SELECT 1 FROM runs r
           WHERE r.guild_id = s.guild_id AND r.game_key = s.game_key AND r.puzzle_id = s.puzzle_id
             AND r.period != ?5
         )
       GROUP BY s.puzzle_id`,
    )
    .bind(guildId, gameKey, startMs, endMs, currentPeriod)
    .all<PuzzleCount>();
  return res.results;
}

/**
 * Results for one puzzle that this server may show: v1 = pasted in this server.
 * (v2 adds known members' results pasted elsewhere when cross_server is on.)
 */
export async function visibleResults(
  db: D1Database,
  guildId: string,
  gameKey: string,
  puzzleId: string,
  beforeMs: number,
): Promise<VisibleResultRow[]> {
  const res = await db
    .prepare(
      `SELECT r.user_id, r.puzzle_id, r.score, r.failed, r.display, s.posted_at
       FROM sightings s
       JOIN results r ON r.user_id = s.user_id AND r.game_key = s.game_key AND r.puzzle_id = s.puzzle_id
       WHERE s.guild_id = ?1 AND s.game_key = ?2 AND s.puzzle_id = ?3 AND s.posted_at < ?4`,
    )
    .bind(guildId, gameKey, puzzleId, beforeMs)
    .all<VisibleResultRow>();
  return res.results;
}

export async function getCrownHolders(db: D1Database, guildId: string, gameKey: string): Promise<string[]> {
  const res = await db
    .prepare("SELECT user_id FROM crowns WHERE guild_id = ? AND game_key = ?")
    .bind(guildId, gameKey)
    .all<{ user_id: string }>();
  return res.results.map((r) => r.user_id);
}

export async function replaceCrownHolders(
  db: D1Database,
  guildId: string,
  gameKey: string,
  userIds: string[],
  puzzleId: string,
  nowMs: number,
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM crowns WHERE guild_id = ? AND game_key = ?").bind(guildId, gameKey),
    ...userIds.map((u) =>
      db
        .prepare("INSERT INTO crowns (guild_id, game_key, user_id, puzzle_id, awarded_at) VALUES (?, ?, ?, ?, ?)")
        .bind(guildId, gameKey, u, puzzleId, nowMs),
    ),
  ]);
}

export async function deleteMemberships(db: D1Database, userIds: string[], guildId: string): Promise<void> {
  if (userIds.length === 0) return;
  await db.batch(
    userIds.map((u) => db.prepare("DELETE FROM memberships WHERE user_id = ? AND guild_id = ?").bind(u, guildId)),
  );
}

/**
 * Takes a short lease on a run so duplicate queue deliveries can't both post.
 * Returns false when the run is done or another consumer holds the lease.
 */
export async function acquireRunLease(db: D1Database, key: RunKey, nowMs: number, leaseMs: number): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE runs SET lease_until = ?4, updated_at = ?5
       WHERE guild_id = ?1 AND game_key = ?2 AND period = ?3 AND status != 'done'
         AND (lease_until IS NULL OR lease_until < ?5)`,
    )
    .bind(key.guildId, key.gameKey, key.period, nowMs + leaseMs, nowMs)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function releaseRunLease(db: D1Database, key: RunKey): Promise<void> {
  await db
    .prepare("UPDATE runs SET lease_until = NULL WHERE guild_id = ?1 AND game_key = ?2 AND period = ?3")
    .bind(key.guildId, key.gameKey, key.period)
    .run();
}

export async function updateRun(
  db: D1Database,
  key: RunKey,
  fields: Partial<Pick<RunRow, "status" | "puzzle_id" | "message_id" | "warning" | "lease_until">>,
  nowMs: number,
): Promise<void> {
  const sets: string[] = ["updated_at = ?4"];
  const values: unknown[] = [key.guildId, key.gameKey, key.period, nowMs];
  for (const [column, value] of Object.entries(fields)) {
    values.push(value ?? null);
    sets.push(`${column} = ?${values.length}`);
  }
  await db
    .prepare(`UPDATE runs SET ${sets.join(", ")} WHERE guild_id = ?1 AND game_key = ?2 AND period = ?3`)
    .bind(...values)
    .run();
}
