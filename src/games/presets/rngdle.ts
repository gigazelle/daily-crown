import { digitsOnly } from "../normalize";
import type { GameDefinition } from "../types";

// Share text (real pastes):
//   RNGdle 🎲 512642                 RNGdle 🎲 659686
//
//   ⬜ COMMON                        🟦 RARE • Top 19%
//
//   🟩 🌌 Meaning of Life            🟩 🤑 High Roller
//   ⬜ 💧 Hydrogen (1)               🟩 🍽️ Eighty-Six
//   ⬜ ✏️ Carbon (6)                 🟩 ⚖️ Balanced
//   +8 more                          +15 more
//
//   4,111 EP                         13,767 EP
//   https://rngdle.com/              https://rngdle.com
// Each player gets one random roll (0–1,000,000) per day; rarer rolls earn more
// EP (entropy points), so the highest EP wins. The roll is per player, not a
// puzzle number, so the "puzzle" is the server's day (see dailyByPostTime).
// The tier line is a square, an UPPERCASE tier, then (above COMMON) "• Top N%".
// Badge lines start with a square too, but a second emoji follows it.
const TIER = /^[ \t]*(?<emoji>\p{Extended_Pictographic})[ \t]*(?<tier>TRASH|COMMON|UNCOMMON|RARE|EPIC|ANOMALY|MYTHIC)\b[^\n]*$/mu;
const EP = /(?<ep>\d[\d,. ]*)\s*EP\b/u;

export const rngdle: GameDefinition = {
  key: "rngdle",
  name: "RNGdle",
  direction: "desc",
  dailyByPostTime: true,
  header: /\bRNGdle\s*🎲\s*(?<roll>\d[\d,]*)/iu,
  parse(segment, m) {
    const roll = m.groups?.roll;
    const epText = EP.exec(segment)?.groups?.ep?.trim();
    const ep = epText ? digitsOnly(epText) : null;
    if (!roll || !ep) return null;

    const tier = TIER.exec(segment)?.groups;
    const parts = ["🎲", roll, ...(tier?.emoji ? [tier.emoji] : []), `${epText} EP`];
    return { puzzleId: "", failed: false, score: Number(ep), display: parts.join(" ") };
  },
  formatPuzzle: () => "",
};
