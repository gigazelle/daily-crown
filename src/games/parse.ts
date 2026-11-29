import { normalizeShareText } from "./normalize";
import type { GameDefinition, ParsedResult } from "./types";

/**
 * Parses every game found in one message. Each game's header splits the message
 * into segments, so a paste holding several games' results yields one result each.
 * Only the first occurrence of each game counts. Anything unparseable is skipped.
 */
export function parseMessage(content: string, defs: readonly GameDefinition[]): ParsedResult[] {
  if (!content || defs.length === 0) return [];
  const text = normalizeShareText(content);

  const hits: { def: GameDefinition; match: RegExpExecArray }[] = [];
  for (const def of defs) {
    const match = def.header.exec(text);
    if (match) hits.push({ def, match });
  }
  hits.sort((a, b) => a.match.index - b.match.index);

  const results: ParsedResult[] = [];
  for (let i = 0; i < hits.length; i++) {
    const { def, match } = hits[i]!;
    const next = hits.slice(i + 1).find((h) => h.match.index > match.index);
    const segment = text.slice(match.index, next ? next.match.index : text.length);
    try {
      const parsed = def.parse(segment, match);
      if (parsed) results.push({ gameKey: def.key, ...parsed });
    } catch {
      // A broken definition must never stop ingestion of other games.
    }
  }
  return results;
}
