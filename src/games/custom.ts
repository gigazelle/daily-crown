import { countOccurrences, digitsOnly, formatClock, normalizeShareText, parseClock } from "./normalize";
import type { Direction, GameDefinition, ParsedResult } from "./types";

/**
 * How a custom game turns a match into a score:
 * - "int": the `score` group is a number ("4", "1,250")
 * - "time": the `score` group is a clock ("0:31", "1:02:03"), ranked in seconds
 * - "count": count occurrences of `countToken` in the game's part of the message (e.g. "💡")
 */
export type CustomScoring = "int" | "time" | "count";

export interface CustomSpec {
  v: 1;
  name: string;
  regex: string;
  scoring: CustomScoring;
  direction: Direction;
  /** "count" scoring: the text or emoji to count. */
  countToken?: string;
  /** If the `score` group equals this (case-insensitive), the attempt failed, e.g. "X". */
  failToken?: string;
}

export const MAX_REGEX_LENGTH = 300;
const MAX_NAME_LENGTH = 40;
const MAX_PUZZLE_ID_LENGTH = 32;

// A quantified group that itself contains a quantifier, e.g. (a+)+ or (\d*)*.
// This is the classic catastrophic-backtracking shape. The check is a coarse
// heuristic: it rejects some safe patterns, which is fine for admin input.
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/;

export type ValidationResult =
  | { ok: true; spec: CustomSpec; sample: ParsedResult }
  | { ok: false; error: string };

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "game"
  );
}

export function customGameKey(guildId: string, name: string): string {
  return `custom:${guildId}:${slugify(name)}`;
}

export function compileCustomRegex(source: string): RegExp {
  return new RegExp(source, "iu");
}

export function buildCustomDefinition(key: string, spec: CustomSpec): GameDefinition {
  const header = compileCustomRegex(spec.regex);
  const countToken = spec.countToken ? normalizeShareText(spec.countToken) : "";
  const failToken = spec.failToken?.trim().toLowerCase();

  return {
    key,
    name: spec.name,
    direction: spec.direction,
    header,
    parse(segment, m) {
      const rawPuzzle = m.groups?.puzzle?.trim();
      if (!rawPuzzle) return null;
      const puzzleId = (/^[\d,. ]+$/.test(rawPuzzle) ? digitsOnly(rawPuzzle) : rawPuzzle)?.slice(
        0,
        MAX_PUZZLE_ID_LENGTH,
      );
      if (!puzzleId) return null;

      const rawScore = m.groups?.score?.trim() ?? "";
      if (failToken && rawScore.toLowerCase() === failToken) {
        return { puzzleId, failed: true, score: 0, display: rawScore };
      }

      switch (spec.scoring) {
        case "int": {
          const digits = rawScore.replace(/[, ]/g, "");
          if (!/^-?\d+(?:\.\d+)?$/.test(digits)) return null;
          return { puzzleId, failed: false, score: Number(digits), display: rawScore };
        }
        case "time": {
          const seconds = parseClock(rawScore);
          if (seconds === null) return null;
          return { puzzleId, failed: false, score: seconds, display: formatClock(seconds) };
        }
        case "count": {
          const n = countOccurrences(segment, countToken);
          return { puzzleId, failed: false, score: n, display: `${n} × ${spec.countToken}` };
        }
      }
    },
    formatPuzzle: (id) => id,
  };
}

/** Validates an admin-supplied custom game and proves it parses their sample paste. */
export function validateCustomSpec(input: Partial<CustomSpec>, sampleText: string): ValidationResult {
  const name = input.name?.trim() ?? "";
  if (!name || name.length > MAX_NAME_LENGTH) return { ok: false, error: `Name must be 1–${MAX_NAME_LENGTH} characters.` };

  const regex = input.regex?.trim() ?? "";
  if (!regex) return { ok: false, error: "A regex is required." };
  if (regex.length > MAX_REGEX_LENGTH) return { ok: false, error: `Regex must be at most ${MAX_REGEX_LENGTH} characters.` };
  if (NESTED_QUANTIFIER.test(regex)) {
    return { ok: false, error: "Nested repetition like `(a+)+` isn't allowed: it can hang the bot." };
  }

  let compiled: RegExp;
  try {
    compiled = compileCustomRegex(regex);
  } catch (e) {
    return { ok: false, error: `Regex doesn't compile: ${(e as Error).message}` };
  }
  if (!regex.includes("(?<puzzle>")) return { ok: false, error: "Regex needs a `(?<puzzle>...)` group for the puzzle number or date." };

  const scoring = input.scoring;
  if (scoring !== "int" && scoring !== "time" && scoring !== "count") return { ok: false, error: "Unknown scoring mode." };
  if (scoring !== "count" && !regex.includes("(?<score>")) {
    return { ok: false, error: "Regex needs a `(?<score>...)` group for this scoring mode." };
  }
  const countToken = input.countToken?.trim() || undefined;
  if (scoring === "count" && (!countToken || countToken.length > 16)) {
    return { ok: false, error: "Count scoring needs the text or emoji to count (at most 16 characters)." };
  }

  const direction = input.direction;
  if (direction !== "asc" && direction !== "desc") return { ok: false, error: "Unknown direction." };

  if (compiled.test("")) return { ok: false, error: "Regex matches empty text, so it would match every message." };

  const spec: CustomSpec = {
    v: 1,
    name,
    regex,
    scoring,
    direction,
    countToken: scoring === "count" ? countToken : undefined,
    failToken: input.failToken?.trim() || undefined,
  };

  const def = buildCustomDefinition("custom:validate", spec);
  const text = normalizeShareText(sampleText);
  const m = def.header.exec(text);
  if (!m) return { ok: false, error: "The regex didn't match your sample paste." };
  const parsed = def.parse(text.slice(m.index), m);
  if (!parsed) return { ok: false, error: "The regex matched, but the puzzle or score couldn't be read from the sample." };

  return { ok: true, spec, sample: { gameKey: def.key, ...parsed } };
}
