import { describe, expect, it } from "vitest";
import { buildCustomDefinition, customGameKey, slugify, validateCustomSpec } from "../../src/games/custom";
import { parseMessage } from "../../src/games/parse";

const SAMPLE = "Framed #812\n🎥 🟥 🟥 🟩 ⬛ ⬛ ⬛";

describe("validateCustomSpec", () => {
  it("accepts a working spec and parses the sample", () => {
    const result = validateCustomSpec(
      { name: "Framed", regex: "Framed #(?<puzzle>\\d+)", scoring: "count", countToken: "🟥", direction: "asc" },
      SAMPLE,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sample).toMatchObject({ puzzleId: "812", score: 2, display: "2 × 🟥" });
  });

  it("reads a captured integer score and a fail token", () => {
    const spec = { name: "Bandle", regex: "Bandle #(?<puzzle>\\d+) (?<score>\\d|x)/6", scoring: "int" as const, direction: "asc" as const, failToken: "x" };
    const ok = validateCustomSpec(spec, "Bandle #640 3/6");
    expect(ok.ok && ok.sample).toMatchObject({ score: 3, failed: false });
    const failed = validateCustomSpec(spec, "Bandle #640 x/6");
    expect(failed.ok && failed.sample).toMatchObject({ failed: true, display: "x" });
  });

  it("reads a captured time", () => {
    const r = validateCustomSpec(
      { name: "Speedy", regex: "Speedy (?<puzzle>\\d+) in (?<score>\\d+:\\d{2})", scoring: "time", direction: "asc" },
      "Speedy 12 in 1:07",
    );
    expect(r.ok && r.sample).toMatchObject({ score: 67, display: "1:07" });
  });

  const reject = (input: Parameters<typeof validateCustomSpec>[0], sample = SAMPLE) => {
    const r = validateCustomSpec(input, sample);
    expect(r.ok).toBe(false);
    return r.ok ? "" : r.error;
  };
  const base = { name: "Framed", scoring: "count" as const, countToken: "🟥", direction: "asc" as const };

  it("rejects regexes that don't compile", () => {
    expect(reject({ ...base, regex: "Framed #(?<puzzle>\\d+" })).toMatch(/compile/);
  });

  it("requires a puzzle group", () => {
    expect(reject({ ...base, regex: "Framed #\\d+" })).toMatch(/puzzle/);
  });

  it("requires a score group for int/time scoring", () => {
    expect(reject({ ...base, scoring: "int", regex: "Framed #(?<puzzle>\\d+)" })).toMatch(/score/);
  });

  it("rejects nested quantifiers (catastrophic backtracking)", () => {
    expect(reject({ ...base, regex: "(?<puzzle>(\\d+)+)x" })).toMatch(/Nested/);
  });

  it("rejects regexes that match empty text", () => {
    expect(reject({ ...base, regex: "(?<puzzle>\\d*)" })).toMatch(/empty/);
  });

  it("rejects overly long regexes", () => {
    expect(reject({ ...base, regex: `(?<puzzle>\\d)${"a".repeat(300)}` })).toMatch(/at most/);
  });

  it("rejects a regex that doesn't match the sample", () => {
    expect(reject({ ...base, regex: "Wordle (?<puzzle>\\d+)" })).toMatch(/didn't match/);
  });
});

describe("custom definitions", () => {
  it("parse alongside presets in the same message", () => {
    const def = buildCustomDefinition("custom:g:framed", {
      v: 1,
      name: "Framed",
      regex: "Framed #(?<puzzle>\\d+)",
      scoring: "count",
      countToken: "🟥",
      direction: "asc",
    });
    expect(parseMessage(`gm\n${SAMPLE}`, [def])).toEqual([
      { gameKey: "custom:g:framed", puzzleId: "812", score: 2, failed: false, display: "2 × 🟥" },
    ]);
  });

  it("get server-scoped keys", () => {
    expect(slugify("My Cool Game!")).toBe("my-cool-game");
    expect(customGameKey("123", "My Cool Game!")).toBe("custom:123:my-cool-game");
  });
});
