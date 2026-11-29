import { digitsOnly, findEmojiRow, formatNumericPuzzle } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (real paste):
//   Minellion #22
//   110 blocks · Y -46 (Redstone)
//   🟪🟨🟨🟦🟨🟨⬜
//   https://minellion.io/
// You dig from the surface toward bedrock (128 blocks down), so more blocks wins.
// The score is just the block count; the summary shows the stats line and the emoji row.
const STATS = /^[ \t]*(?<blocks>\d[\d,]*)\s*blocks?\b[^\n]*$/imu;

export const minellion: GameDefinition = {
  key: "minellion",
  name: "Minellion",
  direction: "desc",
  header: /\bMinellion\s*#\s*(?<puzzle>[\d,.]+)/iu,
  parse(segment, m) {
    const puzzleId = digitsOnly(m.groups?.puzzle ?? "");
    const stats = STATS.exec(segment);
    const blocks = stats?.groups?.blocks ? digitsOnly(stats.groups.blocks) : null;
    if (!puzzleId || !stats || !blocks) return null;
    const row = findEmojiRow(segment);
    const line = stats[0].trim();
    return { puzzleId, failed: false, score: Number(blocks), display: row ? `${line} ${row}` : line };
  },
  formatPuzzle: formatNumericPuzzle,
};
