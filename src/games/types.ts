/** "asc": lower score wins (guesses, mistakes, seconds). "desc": higher score wins. */
export type Direction = "asc" | "desc";

/** A parsed result for one game in one message. */
export interface ParsedResult {
  gameKey: string;
  puzzleId: string;
  /** Ranking value. Meaningful only among results of the same game and direction. */
  score: number;
  /** Failed attempts never win and always rank after successful ones. */
  failed: boolean;
  /** Short human summary for the summary line, e.g. "4/6*" or "1 mistake". */
  display: string;
}

export type GameParse = Omit<ParsedResult, "gameKey">;

export interface GameDefinition {
  key: string;
  name: string;
  direction: Direction;
  /**
   * Finds this game's share header in normalized text. Must not use the `g` or `y`
   * flags (no lastIndex state). Always compiled with the `u` flag so emoji work.
   */
  header: RegExp;
  /**
   * Parses the segment of the message that starts at this game's header and runs
   * until the next game's header (so one message can hold several games).
   * Returns null when the segment doesn't parse; that message is then skipped for this game.
   */
  parse(segment: string, header: RegExpExecArray): GameParse | null;
  /** How the puzzle id is shown in summaries, e.g. "1234" -> "1,234". Empty for no label. */
  formatPuzzle(puzzleId: string): string;
  /**
   * The share has no puzzle number or date (e.g. a per-player daily roll). parse()
   * returns an empty puzzleId, and ingestion uses the server's day instead: the key
   * of the reset period the post falls in.
   */
  dailyByPostTime?: boolean;
}
