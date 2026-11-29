// DRAFT share samples, reconstructed from memory of each game's share format.
// Replace or extend these with real pastes (including failures) before trusting
// the presets: share formats change, and these may not match them exactly.

export const WORDLE_4 = `Wordle 1,234 4/6

⬛🟨⬛⬛⬛
⬛⬛🟩🟨⬛
🟩🟩🟩⬛⬛
🟩🟩🟩🟩🟩`;

export const WORDLE_HARD_3 = `Wordle 1,234 3/6*

⬜⬜🟨⬜⬜
🟩🟩⬜🟩⬜
🟩🟩🟩🟩🟩`;

export const WORDLE_FAIL = `Wordle 1,234 X/6

⬛⬛⬛⬛⬛
⬛🟨⬛⬛⬛
⬛⬛🟩⬛⬛
🟩⬛🟩⬛⬛
🟩🟩🟩⬛⬛
🟩🟩🟩🟩⬛`;

/** Variation selectors (U+FE0F) after the squares, as some clients paste them. */
export const WORDLE_FE0F = "Wordle 987 2/6\n\n⬛️🟩⬛️🟩🟩\n🟩🟩🟩🟩🟩";

/** European-style thousands separator. */
export const WORDLE_DOT_SEPARATOR = "Wordle 1.234 5/6\n\n🟩🟩🟩🟩🟩";

export const CONNECTIONS_PERFECT = `Connections
Puzzle #567
🟨🟨🟨🟨
🟩🟩🟩🟩
🟦🟦🟦🟦
🟪🟪🟪🟪`;

export const CONNECTIONS_ONE_MISTAKE = `Connections
Puzzle #567
🟨🟨🟨🟨
🟩🟦🟩🟩
🟩🟩🟩🟩
🟦🟦🟦🟦
🟪🟪🟪🟪`;

export const CONNECTIONS_FAIL = `Connections
Puzzle #567
🟨🟨🟨🟨
🟩🟦🟩🟩
🟩🟪🟩🟩
🟦🟩🟦🟦
🟦🟪🟦🟦`;

export const STRANDS_TWO_HINTS = `Strands #289
“Just add water”
💡🔵🔵💡
🔵🟡🔵🔵`;

export const STRANDS_NO_HINTS = `Strands #289
“Just add water”
🔵🔵🟡🔵
🔵🔵🔵`;

export const MINI_TEXT = "I solved the 11/28/2026 New York Times Mini Crossword in 0:31!";

export const MINI_TEXT_WEEKDAY = "I solved the Saturday 11/28/2026 New York Times Mini Crossword in 1:05!";

export const MINI_URL = "https://www.nytimes.com/badges/games/mini.html?d=2026-11-28&t=42&c=abc123&smid=url-share";

/** Several games in one message, spoilered, with chatter in between. */
export const MULTI_GAME = `morning all!
Wordle 1,234 3/6

||⬛🟨⬛⬛⬛
⬛🟩🟩⬛🟨
🟩🟩🟩🟩🟩||

Connections
Puzzle #567
||🟨🟨🟨🟨
🟩🟩🟩🟩
🟦🟦🟦🟦
🟪🟪🟪🟪||

Strands #289
“Just add water”
🔵💡🔵🟡`;

export const NOT_A_SHARE = "anyone else think today's wordle was brutal? took me forever";

// RNGdle: REAL paste.
export const RNGDLE_COMMON = `RNGdle 🎲 512642

⬜ COMMON

🟩 🌌 Meaning of Life
⬜ 💧 Hydrogen (1)
⬜ ✏️ Carbon (6)
+8 more

4,111 EP
https://rngdle.com/`;

// Minellion: REAL paste.
export const MINELLION_110 = `Minellion #22
110 blocks · Y -46 (Redstone)
🟪🟨🟨🟦🟨🟨⬜
https://minellion.io/`;

// Krillion: REAL paste.
export const KRILLION_355 = `Krillion #135 🦐
355

🦑🐟🐟🐟🦑🏮🦑`;

// RNGdle: REAL paste. Tiers above COMMON add "• Top N%" to the tier line.
export const RNGDLE_RARE = `RNGdle 🎲 659686

🟦 RARE • Top 19%

🟩 🤑 High Roller
🟩 🍽️ Eighty-Six
🟩 ⚖️ Balanced
+15 more

13,767 EP
https://rngdle.com`;
