import type { RESTPostAPIChannelMessageJSONBody } from "discord-api-types/v10";
import type { Ranked, Rankable } from "../games/rank";
import type { GameDefinition } from "../games/types";

export interface SummaryEntry extends Rankable {
  display: string;
}

/** Lines shown before collapsing the rest into "+N more". */
export const MAX_SUMMARY_LINES = 40;
const GOLD = 0xf1c40f;

/** "Wordle 1,234"; just "RNGdle" for games without a puzzle label. */
export function puzzleTitle(def: GameDefinition, puzzleId: string): string {
  return `${def.name} ${def.formatPuzzle(puzzleId)}`.trim();
}

function joinNames(mentions: string[]): string {
  if (mentions.length <= 1) return mentions.join("");
  return `${mentions.slice(0, -1).join(", ")} and ${mentions.at(-1)}`;
}

export function summaryLines(ranked: Ranked<SummaryEntry>[], maxLines = MAX_SUMMARY_LINES): string[] {
  const lines = ranked.slice(0, maxLines).map(({ entry, rank, winner }) => {
    const marker = winner ? "👑" : `\`${String(rank).padStart(2, " ")}.\``;
    return `${marker} <@${entry.userId}> — ${entry.display}`;
  });
  if (ranked.length > maxLines) lines.push(`…and ${ranked.length - maxLines} more`);
  return lines;
}

/**
 * The end-of-day post. Mentions render as names but never ping anyone:
 * allowed_mentions is empty.
 */
export function renderSummary(opts: {
  def: GameDefinition;
  puzzleId: string;
  ranked: Ranked<SummaryEntry>[];
  periodKey: string;
  warning?: string | null;
}): RESTPostAPIChannelMessageJSONBody {
  const { def, puzzleId, ranked } = opts;
  const title = puzzleTitle(def, puzzleId);
  const winners = ranked.filter((r) => r.winner).map((r) => `<@${r.entry.userId}>`);

  let content = winners.length
    ? `👑 **${title}**: the crown goes to ${joinNames(winners)}!`
    : `**${title}**: nobody solved it today.`;
  if (opts.warning) content += `\n⚠️ ${opts.warning}`;

  const players = ranked.length;
  return {
    content,
    embeds: [
      {
        title: `${title} results`,
        description: summaryLines(ranked).join("\n"),
        color: GOLD,
        footer: { text: `${players} player${players === 1 ? "" : "s"} · ${opts.periodKey}` },
      },
    ],
    allowed_mentions: { parse: [] },
  };
}
