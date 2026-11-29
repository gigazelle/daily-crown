import { describe, expect, it } from "vitest";
import {
  currentOpenPeriod,
  isOnQuarterHour,
  isValidTimeZone,
  latestClosedPeriod,
  normalizeResetTime,
  periodForKey,
  zonedTimeToUtc,
} from "../../src/time/schedule";

const iso = (ms: number) => new Date(ms).toISOString();
const NY = "America/New_York";

describe("zonedTimeToUtc", () => {
  it("converts a normal winter and summer time", () => {
    expect(iso(zonedTimeToUtc({ year: 2026, month: 1, day: 15 }, 0, 0, NY))).toBe("2026-01-15T05:00:00.000Z");
    expect(iso(zonedTimeToUtc({ year: 2026, month: 7, day: 15 }, 0, 0, NY))).toBe("2026-07-15T04:00:00.000Z");
  });

  it("moves a time skipped by spring-forward to after the gap", () => {
    // 2026-03-08 02:30 doesn't exist in New York; it becomes 03:30 EDT.
    expect(iso(zonedTimeToUtc({ year: 2026, month: 3, day: 8 }, 2, 30, NY))).toBe("2026-03-08T07:30:00.000Z");
  });

  it("uses the first occurrence of a time repeated by fall-back", () => {
    // 2026-11-01 01:30 happens twice in New York; the first is EDT (UTC-4).
    expect(iso(zonedTimeToUtc({ year: 2026, month: 11, day: 1 }, 1, 30, NY))).toBe("2026-11-01T05:30:00.000Z");
  });

  it("handles half-hour offsets", () => {
    expect(iso(zonedTimeToUtc({ year: 2026, month: 11, day: 28 }, 0, 0, "Asia/Kolkata"))).toBe(
      "2026-11-27T18:30:00.000Z",
    );
  });

  it("handles positive-offset DST zones", () => {
    // Europe/Berlin spring-forward 2026-03-29: 02:30 doesn't exist, becomes 03:30 CEST.
    expect(iso(zonedTimeToUtc({ year: 2026, month: 3, day: 29 }, 2, 30, "Europe/Berlin"))).toBe(
      "2026-03-29T01:30:00.000Z",
    );
  });
});

describe("latestClosedPeriod", () => {
  it("returns the period closed by today's reset once it has passed", () => {
    const now = Date.parse("2026-11-28T05:00:00Z"); // exactly 00:00 EST on Nov 28
    const p = latestClosedPeriod(now, "00:00", NY);
    expect(p.key).toBe("2026-11-28");
    expect(iso(p.startMs)).toBe("2026-11-27T05:00:00.000Z");
    expect(iso(p.endMs)).toBe("2026-11-28T05:00:00.000Z");
  });

  it("returns yesterday's period before today's reset", () => {
    const now = Date.parse("2026-11-28T04:59:00Z"); // 23:59 EST on Nov 27
    expect(latestClosedPeriod(now, "00:00", NY).key).toBe("2026-11-27");
  });

  it("makes a 23-hour period on spring-forward day", () => {
    const p = periodForKey("2026-03-09", "00:00", NY);
    expect((p.endMs - p.startMs) / 3_600_000).toBe(23);
  });

  it("makes a 25-hour period on fall-back day", () => {
    const p = periodForKey("2026-11-02", "00:00", NY);
    expect((p.endMs - p.startMs) / 3_600_000).toBe(25);
  });

  it("agrees with periodForKey", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const p = latestClosedPeriod(now, "21:30", "Europe/London");
    expect(periodForKey(p.key, "21:30", "Europe/London")).toEqual(p);
  });
});

describe("currentOpenPeriod", () => {
  it("starts where the latest closed period ends", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const closed = latestClosedPeriod(now, "00:00", NY);
    const open = currentOpenPeriod(now, "00:00", NY);
    expect(open.startMs).toBe(closed.endMs);
    expect(open.key).toBe("2026-11-29");
    expect(open.endMs).toBeGreaterThan(now);
  });
});

describe("validation helpers", () => {
  it("normalizes and checks reset times", () => {
    expect(normalizeResetTime("7:15")).toBe("07:15");
    expect(normalizeResetTime("24:00")).toBeNull();
    expect(isOnQuarterHour("21:30")).toBe(true);
    expect(isOnQuarterHour("21:31")).toBe(false);
  });

  it("checks timezones", () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});
