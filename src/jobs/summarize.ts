import type { DiscordClient } from "../discord/rest";
import {
  acquireRunLease,
  loadSummarizeContext,
  type PuzzleCount,
  puzzleCountsInWindow,
  releaseRunLease,
  type RunKey,
  updateRun,
  visibleResults,
} from "../db/queries";
import { rankResults, type Ranked } from "../games/rank";
import { definitionFor } from "../games/registry";
import { renderSummary, type SummaryEntry } from "../render/summary";
import { periodForKey } from "../time/schedule";
import { moveCrown } from "./crown";
import { pollChannels } from "./poll";

const LEASE_MS = 5 * 60 * 1000;

export type SummarizeOutcome = "posted" | "nobody-played" | "skipped" | "not-configured";

/** The puzzle most players posted in the window. Ties go to the newest puzzle. */
export function pickPuzzle(counts: readonly PuzzleCount[]): string | null {
  let best: PuzzleCount | null = null;
  for (const c of counts) {
    if (!best || c.n > best.n || (c.n === best.n && comparePuzzleIds(c.puzzle_id, best.puzzle_id) > 0)) best = c;
  }
  return best?.puzzle_id ?? null;
}

function comparePuzzleIds(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0; // ISO dates sort lexicographically
}

export interface StandingsInput {
  db: D1Database;
  guildId: string;
  gameKey: string;
  periodKey: string;
  startMs: number;
  endMs: number;
  direction: "asc" | "desc";
  /** Reuse an already-chosen puzzle (retries must not switch puzzles). */
  puzzleId?: string | null;
}

/** Picks the period's puzzle and ranks the results this server can see. */
export async function computeStandings(
  input: StandingsInput,
): Promise<{ puzzleId: string; ranked: Ranked<SummaryEntry>[] } | null> {
  const puzzleId =
    input.puzzleId ??
    pickPuzzle(
      await puzzleCountsInWindow(input.db, input.guildId, input.gameKey, input.startMs, input.endMs, input.periodKey),
    );
  if (!puzzleId) return null;

  const rows = await visibleResults(input.db, input.guildId, input.gameKey, puzzleId, input.endMs);
  const ranked = rankResults(
    rows.map((r) => ({
      userId: r.user_id,
      score: r.score,
      failed: r.failed === 1,
      postedAt: r.posted_at,
      display: r.display,
    })),
    input.direction,
  );
  return { puzzleId, ranked };
}

/**
 * Posts one game's end-of-day summary for one server and moves its crown.
 * Safe under duplicate delivery: a lease stops concurrent runs, the chosen puzzle
 * is saved before side effects, crown moves are idempotent, and a run that
 * already has a message id never posts again.
 */
export async function summarize(
  db: D1Database,
  discord: DiscordClient,
  key: RunKey,
  nowMs: number,
): Promise<SummarizeOutcome> {
  const { run, guild, game } = await loadSummarizeContext(db, key);
  if (!run || run.status === "done") return "skipped";

  const def = game && definitionFor(game);
  if (!guild || !game || !game.enabled || !def) {
    await updateRun(db, key, { status: "done" }, nowMs);
    return "not-configured";
  }

  if (!(await acquireRunLease(db, key, nowMs, LEASE_MS))) return "skipped";

  try {
    const period = periodForKey(key.period, game.reset_time, game.timezone);

    // Catch posts made since the last tick, once, before choosing the puzzle.
    if (!run.puzzle_id) await pollChannels(db, discord, [guild.channel_id], nowMs, { maxPagesPerChannel: 3 });

    const standings = await computeStandings({
      db,
      guildId: key.guildId,
      gameKey: key.gameKey,
      periodKey: key.period,
      startMs: period.startMs,
      endMs: period.endMs,
      direction: def.direction,
      puzzleId: run.puzzle_id,
    });

    if (!standings) {
      // Nobody played: no post, but yesterday's crown still comes off.
      if (game.role_id) {
        await moveCrown(
          db,
          discord,
          { guildId: key.guildId, gameKey: key.gameKey, gameName: def.name, roleId: game.role_id, winners: [], puzzleId: "" },
          nowMs,
        );
      }
      await updateRun(db, key, { status: "done", lease_until: null }, nowMs);
      return "nobody-played";
    }

    const { puzzleId, ranked } = standings;
    if (!run.puzzle_id) await updateRun(db, key, { puzzle_id: puzzleId }, nowMs);

    let warning: string | null = null;
    if (game.role_id) {
      const winners = ranked.filter((r) => r.winner).map((r) => r.entry.userId);
      const crown = await moveCrown(
        db,
        discord,
        { guildId: key.guildId, gameKey: key.gameKey, gameName: def.name, roleId: game.role_id, winners, puzzleId },
        nowMs,
      );
      warning = crown.warning;
    }

    let messageId = run.message_id;
    if (!messageId) {
      const message = await discord.createMessage(
        guild.channel_id,
        renderSummary({ def, puzzleId, ranked, periodKey: key.period, warning }),
      );
      messageId = message.id;
    }
    await updateRun(db, key, { status: "done", message_id: messageId, warning, lease_until: null }, nowMs);
    return "posted";
  } catch (e) {
    await releaseRunLease(db, key).catch(() => {});
    throw e;
  }
}
