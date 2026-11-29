import { digitsOnly, formatNumericPuzzle } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (draft, verify against real pastes):
//   Wordle 1,234 4/6*
//
//   ⬛🟨⬛⬛⬛
//   ...
// "X/6" is a failed attempt; a trailing "*" means hard mode. The puzzle number
// may use "," "." or a space as a thousands separator depending on locale.
export const wordle: GameDefinition = {
  key: "wordle",
  name: "Wordle",
  direction: "asc",
  header: /\bWordle\s+(?<puzzle>\d{1,3}(?:[,. ]\d{3})+|\d+)\s+(?<score>[1-6X])\/6(?<hard>\*)?/iu,
  parse(_segment, m) {
    const puzzleId = digitsOnly(m.groups?.puzzle ?? "");
    const raw = m.groups?.score?.toUpperCase();
    if (!puzzleId || !raw) return null;
    const failed = raw === "X";
    return {
      puzzleId,
      failed,
      score: failed ? 7 : Number(raw),
      display: `${raw}/6${m.groups?.hard ? "*" : ""}`,
    };
  },
  formatPuzzle: formatNumericPuzzle,
};
