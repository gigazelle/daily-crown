export interface PollJob {
  type: "poll";
  channelIds: string[];
}

export interface SummarizeJob {
  type: "summarize";
  guildId: string;
  gameKey: string;
  period: string;
}

export type JobMessage = PollJob | SummarizeJob;

/** Sends jobs to the queue. Injected so tests can capture jobs instead of running them. */
export type JobSender = (jobs: JobMessage[]) => Promise<void>;

/**
 * Channels per poll job. Each channel costs at least one Discord call, and Workers
 * Free allows 50 subrequests per invocation, so leave headroom for paging.
 */
export const CHANNELS_PER_POLL_JOB = 25;
