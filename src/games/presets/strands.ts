import { countOccurrences, digitsOnly, formatNumericPuzzle } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (draft, verify against real pastes):
//   Strands #123
//   “Theme clue”
//   💡🔵🔵🔵
//   🔵🟡🔵🔵
// 🔵 theme word, 🟡 spangram, 💡 hint used. Strands can't be failed; fewer hints wins.
export const strands: GameDefinition = {
  key: "strands",
  name: "Strands",
  direction: "asc",
  header: /\bStrands\s*#\s*(?<puzzle>[\d,.]+)/iu,
  parse(segment, m) {
    const puzzleId = digitsOnly(m.groups?.puzzle ?? "");
    if (!puzzleId) return null;
    // Require a grid so a bare mention of "Strands #123" doesn't count.
    if (!/[🔵🟡]/u.test(segment)) return null;
    const hints = countOccurrences(segment, "💡");
    return {
      puzzleId,
      failed: false,
      score: hints,
      display: hints === 0 ? "no hints" : `${hints} hint${hints === 1 ? "" : "s"}`,
    };
  },
  formatPuzzle: formatNumericPuzzle,
};
