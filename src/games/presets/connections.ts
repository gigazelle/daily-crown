import { digitsOnly, formatNumericPuzzle } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (draft, verify against real pastes):
//   Connections
//   Puzzle #567
//   🟨🟨🟨🟨
//   🟩🟦🟩🟩
//   ...
// Each row is one guess. A single-color row is a solved group; any other row is
// a mistake. The game ends after 4 mistakes, so fewer than 4 solved rows = failed.
const ROW = /^[🟨🟩🟦🟪]{4}$/u;

export const connections: GameDefinition = {
  key: "connections",
  name: "Connections",
  direction: "asc",
  header: /\bConnections\s*\n\s*Puzzle\s*#\s*(?<puzzle>[\d,.]+)/iu,
  parse(segment, m) {
    const puzzleId = digitsOnly(m.groups?.puzzle ?? "");
    if (!puzzleId) return null;

    const rows = segment
      .split("\n")
      .map((line) => line.replace(/\s+/g, ""))
      .filter((line) => ROW.test(line));
    if (rows.length === 0) return null;

    const solved = rows.filter((row) => new Set(row).size === 1).length;
    const mistakes = rows.length - solved;
    const failed = solved < 4;
    return {
      puzzleId,
      failed,
      // Among failures, more groups solved ranks higher.
      score: failed ? mistakes + (4 - solved) : mistakes,
      display: failed
        ? `failed (${solved}/4 groups)`
        : mistakes === 0
          ? "perfect"
          : `${mistakes} mistake${mistakes === 1 ? "" : "s"}`,
    };
  },
  formatPuzzle: formatNumericPuzzle,
};
