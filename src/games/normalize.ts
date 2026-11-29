/** Longest message text we parse. Discord caps messages at 2,000 (4,000 with Nitro). */
export const MAX_PARSE_LENGTH = 4000;

/**
 * Normalizes pasted share text so game patterns see one consistent form:
 * - CRLF / CR become LF
 * - U+FE0F (emoji presentation selector) is removed, so "⬛️" and "⬛" are the same
 * - zero-width spaces / word joiners are removed (ZWJ U+200D is kept: it is part of emoji sequences)
 * - non-breaking spaces become plain spaces
 * - Discord spoiler bars "||" are removed, since people often spoiler their grids
 */
export function normalizeShareText(text: string): string {
  return text
    .slice(0, MAX_PARSE_LENGTH)
    .replace(/\r\n?/g, "\n")
    .replace(/️/g, "")
    .replace(/[​⁠﻿]/g, "")
    .replace(/ /g, " ")
    .replace(/\|\|/g, "");
}

/** "1,234" / "1.234" / "1 234" -> "1234". Returns null if no digits. */
export function digitsOnly(value: string): string | null {
  const digits = value.replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "");
  return digits.length > 0 ? digits : null;
}

/** "0:31" -> 31, "1:02:03" -> 3723. Returns null when malformed. */
export function parseClock(value: string): number | null {
  const parts = value.trim().split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

/** 31 -> "0:31", 3723 -> "1:02:03". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** Counts non-overlapping occurrences of `needle` in `haystack`. */
export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) count++;
  return count;
}

const EMOJI_ROW =
  /^[ \t]*(?<row>\p{Extended_Pictographic}(?:[ \t]*(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍))*)[ \t]*$/mu;

/** First line made only of emoji (e.g. a result grid row), spaces removed. */
export function findEmojiRow(text: string): string | null {
  return EMOJI_ROW.exec(text)?.groups?.row?.replace(/[ \t]+/g, "") ?? null;
}

export function formatNumericPuzzle(puzzleId: string): string {
  return /^\d+$/.test(puzzleId) ? Number(puzzleId).toLocaleString("en-US") : puzzleId;
}
