// Reset times are stored as a local wall-clock "HH:MM" plus an IANA timezone,
// so they follow DST. All arithmetic here goes through Intl, which workerd ships
// with full timezone data.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface LocalDate {
  year: number;
  month: number; // 1-12
  day: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

interface WallClock extends LocalDate {
  hour: number;
  minute: number;
  second: number;
}

function wallClock(utcMs: number, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(utcMs))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** UTC offset of `timeZone` at `utcMs`, in minutes (e.g. -300 for EST). */
export function offsetMinutes(utcMs: number, timeZone: string): number {
  const w = wallClock(utcMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / MINUTE);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Parses "HH:MM" (24h). Returns null when malformed. */
export function parseResetTime(value: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** The cron ticks every 15 minutes, so reset times sit on that grid. */
export function isOnQuarterHour(value: string): boolean {
  const t = parseResetTime(value);
  return t !== null && t.minute % 15 === 0;
}

export function normalizeResetTime(value: string): string | null {
  const t = parseResetTime(value);
  return t ? `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}` : null;
}

/**
 * UTC instant for a local wall-clock time.
 * - A time skipped by spring-forward resolves to the moment after the gap (02:30 -> 03:30).
 * - A time repeated by fall-back resolves to its first occurrence.
 */
export function zonedTimeToUtc(date: LocalDate, hour: number, minute: number, timeZone: string): number {
  const naive = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  // At most one transition happens around a given day, so the offsets 12h either
  // side are the two possible offsets for this wall time.
  const before = offsetMinutes(naive - 12 * HOUR, timeZone);
  const after = offsetMinutes(naive + 12 * HOUR, timeZone);
  const candidates = [...new Set([naive - before * MINUTE, naive - after * MINUTE])];

  const valid = candidates.filter((utc) => {
    const w = wallClock(utc, timeZone);
    return (
      w.year === date.year && w.month === date.month && w.day === date.day && w.hour === hour && w.minute === minute
    );
  });
  return valid.length > 0 ? Math.min(...valid) : Math.max(...candidates);
}

export function localDateOf(utcMs: number, timeZone: string): LocalDate {
  const { year, month, day } = wallClock(utcMs, timeZone);
  return { year, month, day };
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function formatLocalDate(date: LocalDate): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export interface Period {
  /** Local date of the reset that closes this period, "YYYY-MM-DD". */
  key: string;
  /** Instant of the previous reset (window start, inclusive). */
  startMs: number;
  /** Instant of this period's reset (window end, exclusive). */
  endMs: number;
}

/** The period closed by the most recent reset at or before `nowMs`. */
export function latestClosedPeriod(nowMs: number, resetTime: string, timeZone: string): Period {
  const t = parseResetTime(resetTime);
  if (!t) throw new Error(`invalid reset time: ${resetTime}`);

  let date = localDateOf(nowMs, timeZone);
  let endMs = zonedTimeToUtc(date, t.hour, t.minute, timeZone);
  if (endMs > nowMs) {
    date = addDays(date, -1);
    endMs = zonedTimeToUtc(date, t.hour, t.minute, timeZone);
  }
  const startMs = zonedTimeToUtc(addDays(date, -1), t.hour, t.minute, timeZone);
  return { key: formatLocalDate(date), startMs, endMs };
}

/** Rebuilds a period's window from its key ("YYYY-MM-DD", the local date of its reset). */
export function periodForKey(key: string, resetTime: string, timeZone: string): Period {
  const t = parseResetTime(resetTime);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!t || !m) throw new Error(`invalid period ${key} / ${resetTime}`);
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return {
    key,
    startMs: zonedTimeToUtc(addDays(date, -1), t.hour, t.minute, timeZone),
    endMs: zonedTimeToUtc(date, t.hour, t.minute, timeZone),
  };
}

/** The period still open at `nowMs` (for live standings). */
export function currentOpenPeriod(nowMs: number, resetTime: string, timeZone: string): Period {
  const closed = latestClosedPeriod(nowMs, resetTime, timeZone);
  const t = parseResetTime(resetTime)!;
  const [y, m, d] = closed.key.split("-").map(Number) as [number, number, number];
  const next = addDays({ year: y, month: m, day: d }, 1);
  return { key: formatLocalDate(next), startMs: closed.endMs, endMs: zonedTimeToUtc(next, t.hour, t.minute, timeZone) };
}
