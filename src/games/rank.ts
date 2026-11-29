import type { Direction } from "./types";

export interface Rankable {
  userId: string;
  score: number;
  failed: boolean;
  postedAt: number;
}

export interface Ranked<T extends Rankable> {
  entry: T;
  /** Standard competition ranking: ties share a rank and the next rank skips (1, 1, 3). */
  rank: number;
  winner: boolean;
}

/**
 * Orders results best-first. Failed attempts always come last. Ties share a rank
 * and, when best, share the crown; post time only orders lines, never breaks a tie.
 * If everyone failed, nobody wins.
 */
export function rankResults<T extends Rankable>(entries: readonly T[], direction: Direction): Ranked<T>[] {
  const sign = direction === "asc" ? 1 : -1;
  const sorted = [...entries].sort(
    (a, b) => Number(a.failed) - Number(b.failed) || sign * (a.score - b.score) || a.postedAt - b.postedAt,
  );

  const ranked: Ranked<T>[] = [];
  sorted.forEach((entry, i) => {
    const prev = ranked[i - 1];
    const tiedWithPrev = prev !== undefined && prev.entry.failed === entry.failed && prev.entry.score === entry.score;
    const rank = tiedWithPrev ? prev.rank : i + 1;
    ranked.push({ entry, rank, winner: rank === 1 && !entry.failed });
  });
  return ranked;
}
