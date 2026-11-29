import { buildCustomDefinition, type CustomSpec } from "./custom";
import { connections } from "./presets/connections";
import { krillion } from "./presets/krillion";
import { minellion } from "./presets/minellion";
import { mini } from "./presets/mini";
import { rngdle } from "./presets/rngdle";
import { strands } from "./presets/strands";
import { wordle } from "./presets/wordle";
import type { GameDefinition } from "./types";

export const PRESETS: Readonly<Record<string, GameDefinition>> = {
  [wordle.key]: wordle,
  [connections.key]: connections,
  [strands.key]: strands,
  [mini.key]: mini,
  [rngdle.key]: rngdle,
  [minellion.key]: minellion,
  [krillion.key]: krillion,
};

/** Choices for the preset dropdown (Discord allows up to 25). */
export const PRESET_CHOICES = Object.values(PRESETS).map((d) => ({ name: d.name, value: d.key }));

export interface GameRowLike {
  game_key: string;
  kind: string;
  spec_json: string | null;
}

const customCache = new Map<string, GameDefinition>();

/** Resolves a stored game row to its definition. Returns null for unknown/broken rows. */
export function definitionFor(row: GameRowLike): GameDefinition | null {
  if (row.kind === "preset") return PRESETS[row.game_key] ?? null;
  if (row.kind !== "custom" || !row.spec_json) return null;

  const cacheKey = `${row.game_key}\u0000${row.spec_json}`;
  let def = customCache.get(cacheKey);
  if (!def) {
    try {
      def = buildCustomDefinition(row.game_key, JSON.parse(row.spec_json) as CustomSpec);
    } catch {
      return null;
    }
    customCache.set(cacheKey, def);
  }
  return def;
}
