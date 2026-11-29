import { formatClock, parseClock } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (draft, verify against real pastes). Two shapes are accepted:
//   I solved the 11/28/2026 New York Times Mini Crossword in 0:31!
//   https://www.nytimes.com/badges/games/mini.html?d=2026-11-28&t=31&c=...
// The Mini has no puzzle number, so the puzzle id is its date (YYYY-MM-DD).
export const mini: GameDefinition = {
  key: "mini",
  name: "NYT Mini",
  direction: "asc",
  header:
    /(?:\bsolved the (?:[a-z]+day,?\s+)?(?<date>\d{1,2}\/\d{1,2}\/\d{4}) New York Times Mini Crossword in (?<time>(?:\d+:)?\d{1,2}:\d{2}))|(?:nytimes\.com\/badges\/games\/mini\.html\?d=(?<isodate>\d{4}-\d{2}-\d{2})&t=(?<secs>\d+))/iu,
  parse(_segment, m) {
    const g = m.groups ?? {};
    let puzzleId: string | null = null;
    let seconds: number | null = null;

    if (g.date && g.time) {
      const [month, day, year] = g.date.split("/");
      puzzleId = `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
      seconds = parseClock(g.time);
    } else if (g.isodate && g.secs) {
      puzzleId = g.isodate;
      seconds = Number(g.secs);
    }
    if (!puzzleId || seconds === null || !Number.isFinite(seconds)) return null;

    return { puzzleId, failed: false, score: seconds, display: formatClock(seconds) };
  },
  formatPuzzle: (puzzleId) => puzzleId,
};
