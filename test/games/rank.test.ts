import { describe, expect, it } from "vitest";
import { rankResults } from "../../src/games/rank";

const r = (userId: string, score: number, failed = false, postedAt = 0) => ({ userId, score, failed, postedAt });

describe("rankResults", () => {
  it("ranks lower-is-better and crowns the best", () => {
    const ranked = rankResults([r("b", 4), r("a", 3), r("c", 5)], "asc");
    expect(ranked.map((x) => [x.entry.userId, x.rank, x.winner])).toEqual([
      ["a", 1, true],
      ["b", 2, false],
      ["c", 3, false],
    ]);
  });

  it("ranks higher-is-better", () => {
    expect(rankResults([r("a", 10), r("b", 90)], "desc")[0]!.entry.userId).toBe("b");
  });

  it("shares the crown on ties and skips the next rank", () => {
    const ranked = rankResults([r("a", 3, false, 2), r("b", 3, false, 1), r("c", 4)], "asc");
    expect(ranked.map((x) => [x.entry.userId, x.rank, x.winner])).toEqual([
      ["b", 1, true],
      ["a", 1, true],
      ["c", 3, false],
    ]);
  });

  it("puts failures last, even with better raw scores", () => {
    const ranked = rankResults([r("f", 0, true), r("a", 6)], "asc");
    expect(ranked.map((x) => [x.entry.userId, x.winner])).toEqual([
      ["a", true],
      ["f", false],
    ]);
  });

  it("crowns nobody when everyone failed", () => {
    expect(rankResults([r("a", 7, true), r("b", 7, true)], "asc").some((x) => x.winner)).toBe(false);
  });

  it("handles no entries", () => {
    expect(rankResults([], "asc")).toEqual([]);
  });
});
