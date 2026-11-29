import { describe, expect, it } from "vitest";
import { rankResults } from "../../src/games/rank";
import { PRESETS } from "../../src/games/registry";
import { renderSummary } from "../../src/render/summary";

const entry = (userId: string, score: number, failed = false) => ({ userId, score, failed, postedAt: 0, display: `${score}/6` });

describe("renderSummary", () => {
  it("collapses long lists and keeps within Discord limits", () => {
    const ranked = rankResults(
      Array.from({ length: 55 }, (_, i) => entry(String(1000 + i), 1 + (i % 6))),
      "asc",
    );
    const body = renderSummary({ def: PRESETS.wordle!, puzzleId: "1234", ranked, periodKey: "2026-11-28" });
    const lines = body.embeds![0]!.description!.split("\n");
    expect(lines).toHaveLength(41);
    expect(lines.at(-1)).toBe("…and 15 more");
    expect(body.embeds![0]!.description!.length).toBeLessThan(4096);
    expect(body.embeds![0]!.footer!.text).toBe("55 players · 2026-11-28");
  });

  it("says when nobody solved it", () => {
    const ranked = rankResults([entry("1", 7, true)], "asc");
    const body = renderSummary({ def: PRESETS.wordle!, puzzleId: "1234", ranked, periodKey: "2026-11-28" });
    expect(body.content).toBe("**Wordle 1,234**: nobody solved it today.");
  });

  it("never pings", () => {
    const body = renderSummary({ def: PRESETS.wordle!, puzzleId: "1", ranked: rankResults([entry("1", 3)], "asc"), periodKey: "x" });
    expect(body.allowed_mentions).toEqual({ parse: [] });
  });
});
