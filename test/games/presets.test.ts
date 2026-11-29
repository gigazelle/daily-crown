import { describe, expect, it } from "vitest";
import { parseMessage } from "../../src/games/parse";
import { PRESETS } from "../../src/games/registry";
import * as S from "../fixtures/shares";

const all = Object.values(PRESETS);
const one = (text: string) => {
  const results = parseMessage(text, all);
  expect(results).toHaveLength(1);
  return results[0]!;
};

describe("wordle", () => {
  it("reads a solved puzzle and strips the thousands separator", () => {
    expect(one(S.WORDLE_4)).toEqual({ gameKey: "wordle", puzzleId: "1234", score: 4, failed: false, display: "4/6" });
  });

  it("keeps the hard-mode star in the display", () => {
    expect(one(S.WORDLE_HARD_3)).toMatchObject({ score: 3, display: "3/6*" });
  });

  it("treats X/6 as a failure", () => {
    expect(one(S.WORDLE_FAIL)).toMatchObject({ failed: true, display: "X/6" });
  });

  it("ignores U+FE0F variation selectors", () => {
    expect(one(S.WORDLE_FE0F)).toMatchObject({ puzzleId: "987", score: 2 });
  });

  it("accepts a dot thousands separator", () => {
    expect(one(S.WORDLE_DOT_SEPARATOR)).toMatchObject({ puzzleId: "1234", score: 5 });
  });

  it("formats the puzzle number for display", () => {
    expect(PRESETS.wordle!.formatPuzzle("1234")).toBe("1,234");
  });
});

describe("connections", () => {
  it("reads a perfect game", () => {
    expect(one(S.CONNECTIONS_PERFECT)).toEqual({
      gameKey: "connections",
      puzzleId: "567",
      score: 0,
      failed: false,
      display: "perfect",
    });
  });

  it("counts mixed-color rows as mistakes", () => {
    expect(one(S.CONNECTIONS_ONE_MISTAKE)).toMatchObject({ score: 1, failed: false, display: "1 mistake" });
  });

  it("fails with fewer than four solved groups", () => {
    expect(one(S.CONNECTIONS_FAIL)).toMatchObject({ failed: true, display: "failed (1/4 groups)" });
  });
});

describe("strands", () => {
  it("counts hints", () => {
    expect(one(S.STRANDS_TWO_HINTS)).toMatchObject({ gameKey: "strands", puzzleId: "289", score: 2, display: "2 hints" });
  });

  it("reads a no-hint game", () => {
    expect(one(S.STRANDS_NO_HINTS)).toMatchObject({ score: 0, display: "no hints" });
  });

  it("needs a grid, not just a mention", () => {
    expect(parseMessage("did anyone get Strands #289 yet?", all)).toEqual([]);
  });
});

describe("mini", () => {
  it("reads the text share with the date as the puzzle id", () => {
    expect(one(S.MINI_TEXT)).toEqual({ gameKey: "mini", puzzleId: "2026-11-28", score: 31, failed: false, display: "0:31" });
  });

  it("allows a weekday before the date", () => {
    expect(one(S.MINI_TEXT_WEEKDAY)).toMatchObject({ puzzleId: "2026-11-28", score: 65, display: "1:05" });
  });

  it("reads the badge URL share", () => {
    expect(one(S.MINI_URL)).toMatchObject({ puzzleId: "2026-11-28", score: 42, display: "0:42" });
  });
});

describe("rngdle", () => {
  it("reads the roll, tier emoji and EP from a real share", () => {
    expect(one(S.RNGDLE_COMMON)).toEqual({
      gameKey: "rngdle",
      puzzleId: "", // no puzzle number: ingestion assigns the server's day
      score: 4111,
      failed: false,
      display: "🎲 512642 ⬜ 4,111 EP",
    });
  });

  it("ranks the highest EP first", () => {
    expect(PRESETS.rngdle!.direction).toBe("desc");
    expect(PRESETS.rngdle!.dailyByPostTime).toBe(true);
  });

  it("reads the tier when the line adds a percentile (real RARE share)", () => {
    expect(one(S.RNGDLE_RARE)).toMatchObject({ score: 13767, display: "🎲 659686 🟦 13,767 EP" });
  });

  it("doesn't mistake a badge for the tier", () => {
    const badgeOnly = "RNGdle 🎲 5\n\n🟩 🍀 Rare Find\n🟥 💎 EPIC Loot\n\n10 EP";
    expect(one(badgeOnly)).toMatchObject({ display: "🎲 5 10 EP" });
  });

  it("uses whatever tier emoji the share has, and ignores badge lines", () => {
    const mythic = S.RNGDLE_COMMON.replace("⬜ COMMON", "🟥 MYTHIC").replace("4,111 EP", "98,765 EP");
    expect(one(mythic)).toMatchObject({ score: 98765, display: "🎲 512642 🟥 98,765 EP" });
  });

  it("still parses without a tier line", () => {
    expect(one("RNGdle 🎲 7\n\n12 EP")).toMatchObject({ score: 12, display: "🎲 7 12 EP" });
  });

  it("needs the EP total", () => {
    expect(parseMessage("RNGdle 🎲 512642\n⬜ COMMON", all)).toEqual([]);
  });

  it("parses next to other games in one message", () => {
    expect(parseMessage(`${S.WORDLE_4}\n\n${S.RNGDLE_COMMON}`, all).map((r) => [r.gameKey, r.display])).toEqual([
      ["wordle", "4/6"],
      ["rngdle", "🎲 512642 ⬜ 4,111 EP"],
    ]);
  });
});

describe("minellion", () => {
  it("scores a real share by blocks dug and shows the stats line", () => {
    expect(one(S.MINELLION_110)).toEqual({
      gameKey: "minellion",
      puzzleId: "22",
      score: 110,
      failed: false,
      display: "110 blocks · Y -46 (Redstone) 🟪🟨🟨🟦🟨🟨⬜",
    });
  });

  it("still parses without the emoji row", () => {
    expect(one("Minellion #22\n110 blocks · Y -46 (Redstone)")).toMatchObject({
      score: 110,
      display: "110 blocks · Y -46 (Redstone)",
    });
  });

  it("ranks the most blocks first", () => {
    expect(PRESETS.minellion!.direction).toBe("desc");
  });

  it("handles thousands separators and the singular", () => {
    expect(one("Minellion #1,204\n1 block · Y 63 (Grass)\n🟩")).toMatchObject({ puzzleId: "1204", score: 1, display: "1 block · Y 63 (Grass) 🟩" });
  });

  it("needs the block count", () => {
    expect(parseMessage("Minellion #22 anyone?", all)).toEqual([]);
  });

  it("parses next to other games in one message", () => {
    expect(parseMessage(`${S.MINELLION_110}\n\n${S.WORDLE_4}`, all).map((r) => [r.gameKey, r.score])).toEqual([
      ["minellion", 110],
      ["wordle", 4],
    ]);
  });
});

describe("krillion", () => {
  it("reads the score from a real share", () => {
    expect(one(S.KRILLION_355)).toEqual({
      gameKey: "krillion",
      puzzleId: "135",
      score: 355,
      failed: false,
      display: "355 pts 🦑🐟🐟🐟🦑🏮🦑",
    });
  });

  it("still parses without the emoji row", () => {
    expect(one("Krillion #135 🦐\n355")).toMatchObject({ score: 355, display: "355 pts" });
  });

  it("ranks the highest score first", () => {
    expect(PRESETS.krillion!.direction).toBe("desc");
  });

  it("counts a zero score", () => {
    expect(one("Krillion #135 🦐\n0\n\n⬛⬛⬛⬛⬛⬛⬛")).toMatchObject({ score: 0, display: "0 pts ⬛⬛⬛⬛⬛⬛⬛" });
  });

  it("needs the score line", () => {
    expect(parseMessage("Krillion #135 🦐 was hard today", all)).toEqual([]);
  });

  it("parses next to other games in one message", () => {
    expect(parseMessage(`${S.KRILLION_355}\n\n${S.MINELLION_110}`, all).map((r) => [r.gameKey, r.score])).toEqual([
      ["krillion", 355],
      ["minellion", 110],
    ]);
  });
});

describe("parseMessage", () => {
  it("splits one message into one result per game, through spoiler bars", () => {
    const results = parseMessage(S.MULTI_GAME, all);
    expect(results.map((r) => [r.gameKey, r.puzzleId, r.display])).toEqual([
      ["wordle", "1234", "3/6"],
      ["connections", "567", "perfect"],
      ["strands", "289", "1 hint"],
    ]);
  });

  it("only parses the games it's given", () => {
    expect(parseMessage(S.MULTI_GAME, [PRESETS.strands!]).map((r) => r.gameKey)).toEqual(["strands"]);
  });

  it("skips chatter", () => {
    expect(parseMessage(S.NOT_A_SHARE, all)).toEqual([]);
  });

  it("survives a definition that throws", () => {
    const broken = { ...PRESETS.wordle!, key: "broken", parse: () => { throw new Error("boom"); } };
    expect(parseMessage(S.WORDLE_4, [broken, PRESETS.connections!])).toEqual([]);
    expect(parseMessage(S.MULTI_GAME, [broken, PRESETS.strands!]).map((r) => r.gameKey)).toEqual(["strands"]);
  });
});
