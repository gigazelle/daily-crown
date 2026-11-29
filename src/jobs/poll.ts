import type { APIMessage } from "discord-api-types/v10";
import { BudgetExceededError, DiscordApiError, type DiscordClient } from "../discord/rest";
import { snowflakeToMs } from "../discord/snowflake";
import {
  type CursorUpdate,
  type GameRow,
  loadPollContext,
  MAX_POLL_FAILURES,
  recordPoll,
  type ResultWrite,
} from "../db/queries";
import { parseMessage } from "../games/parse";
import { definitionFor } from "../games/registry";
import type { GameDefinition } from "../games/types";
import { currentOpenPeriod } from "../time/schedule";

/** Message types that can hold a pasted share: DEFAULT (0) and REPLY (19). */
const USER_MESSAGE_TYPES = new Set([0, 19]);

export interface PollOptions {
  /** Max pages (100 messages each) per channel in this invocation. */
  maxPagesPerChannel?: number;
}

export interface PollOutcome {
  channelsPolled: number;
  messagesSeen: number;
  resultsParsed: number;
  /** True when polling stopped early (budget or rate limit); the rest resumes next tick. */
  stoppedEarly: boolean;
}

export interface TrackedGame {
  def: GameDefinition;
  game: Pick<GameRow, "reset_time" | "timezone">;
}

/** Extracts results from one message. Bots, webhooks and system messages are ignored. */
export function resultsFromMessage(message: APIMessage, guildId: string, tracked: readonly TrackedGame[]): ResultWrite[] {
  if (message.author.bot || message.webhook_id || !USER_MESSAGE_TYPES.has(message.type) || !message.content) return [];
  const postedAt = snowflakeToMs(message.id);
  const byKey = new Map(tracked.map((t) => [t.def.key, t]));

  return parseMessage(
    message.content,
    tracked.map((t) => t.def),
  ).flatMap((r) => {
    let puzzleId = r.puzzleId;
    const t = byKey.get(r.gameKey);
    if (t?.def.dailyByPostTime) {
      // No puzzle number in the share: the puzzle is this server's day for the game.
      try {
        puzzleId = currentOpenPeriod(postedAt, t.game.reset_time, t.game.timezone).key;
      } catch {
        return [];
      }
    }
    if (!puzzleId) return [];
    return [
      {
        userId: message.author.id,
        guildId,
        gameKey: r.gameKey,
        puzzleId,
        score: r.score,
        failed: r.failed,
        display: r.display,
        messageId: message.id,
        postedAt,
      },
    ];
  });
}

/**
 * Reads new messages in each channel since its cursor, parses shares, and stores
 * results, sightings and memberships. Everything is written in one D1 batch.
 */
export async function pollChannels(
  db: D1Database,
  discord: DiscordClient,
  channelIds: string[],
  nowMs: number,
  opts: PollOptions = {},
): Promise<PollOutcome> {
  const maxPages = opts.maxPagesPerChannel ?? 5;
  const { cursors, games } = await loadPollContext(db, channelIds);

  const trackedByGuild = new Map<string, TrackedGame[]>();
  for (const game of games) {
    const def = definitionFor(game);
    if (!def) continue;
    const list = trackedByGuild.get(game.guild_id) ?? [];
    list.push({ def, game });
    trackedByGuild.set(game.guild_id, list);
  }

  const writes: ResultWrite[] = [];
  const updates: CursorUpdate[] = [];
  const outcome: PollOutcome = { channelsPolled: 0, messagesSeen: 0, resultsParsed: 0, stoppedEarly: false };

  channels: for (const cursor of cursors) {
    if (cursor.failures >= MAX_POLL_FAILURES) continue;
    const tracked = trackedByGuild.get(cursor.guild_id) ?? [];
    if (tracked.length === 0) continue;

    let after = cursor.last_message_id;
    let progressed: string | null = null;

    for (let page = 0; page < maxPages; page++) {
      if (discord.remaining <= 0) {
        outcome.stoppedEarly = true;
        if (progressed) updates.push({ channelId: cursor.channel_id, lastMessageId: progressed, error: null });
        break channels;
      }
      let messages: APIMessage[];
      try {
        messages = await discord.getMessagesAfter(cursor.channel_id, after);
      } catch (e) {
        if (e instanceof BudgetExceededError || (e instanceof DiscordApiError && e.status === 429)) {
          outcome.stoppedEarly = true;
          if (progressed) updates.push({ channelId: cursor.channel_id, lastMessageId: progressed, error: null });
          break channels;
        }
        updates.push({ channelId: cursor.channel_id, lastMessageId: progressed, error: String(e) });
        continue channels;
      }

      outcome.messagesSeen += messages.length;
      for (const message of messages) {
        const found = resultsFromMessage(message, cursor.guild_id, tracked);
        outcome.resultsParsed += found.length;
        writes.push(...found);
      }
      const last = messages.at(-1);
      if (last) after = progressed = last.id;
      if (messages.length < 100) break;
    }

    outcome.channelsPolled++;
    updates.push({ channelId: cursor.channel_id, lastMessageId: progressed, error: null });
  }

  await recordPoll(db, writes, updates, nowMs);
  return outcome;
}
