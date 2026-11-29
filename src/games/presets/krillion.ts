import { digitsOnly, findEmojiRow, formatNumericPuzzle } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (real paste):
//   Krillion #135 🦐
//   355
//
//   🦑🐟🐟🐟🦑🏮🦑
// Seven trivia prompts, each worth 0–100 points by how rare the answer is
// (700 max), so the highest score wins. The score is the bare number line; the
// emoji row (one per answer) is shown after it.
const SCORE_LINE = /^[ \t]*(?<score>\d[\d,]*)[ \t]*$/mu;

export const krillion: GameDefinition = {
  key: "krillion",
  name: "Krillion",
  direction: "desc",
  header: /\bKrillion\s*#\s*(?<puzzle>[\d,.]+)/iu,
  parse(segment, m) {
    const puzzleId = digitsOnly(m.groups?.puzzle ?? "");
    const raw = SCORE_LINE.exec(segment)?.groups?.score;
    const score = raw ? digitsOnly(raw) : null;
    if (!puzzleId || !score) return null;
    const row = findEmojiRow(segment);
    return { puzzleId, failed: false, score: Number(score), display: row ? `${raw} pts ${row}` : `${raw} pts` };
  },
  formatPuzzle: formatNumericPuzzle,
};
