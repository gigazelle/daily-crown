/** Discord epoch (2015-01-01T00:00:00Z) in unix milliseconds. */
const DISCORD_EPOCH = 1420070400000n;

/** Unix milliseconds encoded in a snowflake. */
export function snowflakeToMs(id: string): number {
  return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

/** Smallest snowflake for a moment in time. Useful as an `after` cursor. */
export function msToSnowflake(ms: number): string {
  const delta = BigInt(Math.max(0, Math.floor(ms))) - DISCORD_EPOCH;
  return (delta < 0n ? 0n : delta << 22n).toString();
}

/** Numeric comparison of two snowflakes (they're too large for JS numbers). */
export function compareSnowflakes(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function maxSnowflake(a: string, b: string): string {
  return compareSnowflakes(a, b) >= 0 ? a : b;
}
