import { claimRuns, loadDispatchContext, type RunKey, touchRuns } from "../db/queries";
import { latestClosedPeriod } from "../time/schedule";
import { CHANNELS_PER_POLL_JOB, type JobMessage, type JobSender } from "./types";

export interface DispatchOutcome {
  pollJobs: number;
  summaryJobs: number;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Runs on every cron tick. Fans work out to the queue so each job gets its own
 * CPU and subrequest budget:
 * - one poll job per batch of channels
 * - one summarize job per (server, game) whose reset has passed and hasn't run yet
 * - re-enqueues runs that were claimed but never finished
 */
export async function dispatch(db: D1Database, send: JobSender, nowMs: number): Promise<DispatchOutcome> {
  const ctx = await loadDispatchContext(db, nowMs);
  const jobs: JobMessage[] = [];

  for (const channelIds of chunk(
    ctx.channels.map((c) => c.channel_id),
    CHANNELS_PER_POLL_JOB,
  )) {
    jobs.push({ type: "poll", channelIds });
  }

  const candidates: RunKey[] = [];
  for (const game of ctx.games) {
    let period;
    try {
      period = latestClosedPeriod(nowMs, game.reset_time, game.timezone);
    } catch {
      continue; // bad stored config; skip rather than break every other server
    }
    // Only periods that end after the game was added.
    if (period.endMs <= game.created_at) continue;
    candidates.push({ guildId: game.guild_id, gameKey: game.game_key, period: period.key });
  }

  const claimed = await claimRuns(db, candidates, nowMs);
  const stale: RunKey[] = ctx.staleRuns.map((r) => ({ guildId: r.guild_id, gameKey: r.game_key, period: r.period }));
  await touchRuns(db, stale, nowMs);

  const summaryJobs = [...claimed, ...stale].map((k): JobMessage => ({ type: "summarize", ...k }));
  jobs.push(...summaryJobs);

  if (jobs.length > 0) await send(jobs);
  return { pollJobs: jobs.length - summaryJobs.length, summaryJobs: summaryJobs.length };
}

/** Queue producer adapter: sendBatch accepts at most 100 messages per call. */
export function queueSender(queue: Queue): JobSender {
  return async (jobs) => {
    for (const batch of chunk(jobs, 100)) {
      await queue.sendBatch(batch.map((body) => ({ body })));
    }
  };
}
