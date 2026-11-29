-- Daily Crown initial schema.
-- Discord snowflakes are stored as TEXT: D1 returns INTEGER columns as JS numbers,
-- which cannot hold a 64-bit snowflake exactly. Compare them with CAST(x AS INTEGER).
-- Timestamps are unix epoch milliseconds (INTEGER).

-- One row per server that has configured the bot.
CREATE TABLE guilds (
  guild_id     TEXT PRIMARY KEY,
  channel_id   TEXT NOT NULL,
  cross_server INTEGER NOT NULL DEFAULT 0,   -- v2: show results from known members pasted elsewhere
  created_at   INTEGER NOT NULL
);

-- Games enabled in a server. Preset keys are global ("wordle"); custom keys are
-- server-scoped ("custom:<guild_id>:<slug>") so they can never collide across servers.
CREATE TABLE games (
  guild_id   TEXT NOT NULL,
  game_key   TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('preset', 'custom')),
  spec_json  TEXT,                            -- custom game definition (NULL for presets)
  reset_time TEXT NOT NULL,                   -- local wall-clock "HH:MM"
  timezone   TEXT NOT NULL,                   -- IANA zone, e.g. "America/New_York"
  role_id    TEXT,                            -- crown role (NULL = no crown)
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, game_key)
);

-- Ingestion cursor per registered channel.
CREATE TABLE channel_cursors (
  channel_id      TEXT PRIMARY KEY,
  guild_id        TEXT NOT NULL,
  last_message_id TEXT NOT NULL,
  last_polled_at  INTEGER,
  failures        INTEGER NOT NULL DEFAULT 0, -- consecutive poll failures; polling pauses at a threshold
  last_error      TEXT
);
CREATE INDEX channel_cursors_guild ON channel_cursors (guild_id);

-- The one stored result per player per puzzle. First post wins.
CREATE TABLE results (
  user_id          TEXT NOT NULL,
  game_key         TEXT NOT NULL,
  puzzle_id        TEXT NOT NULL,
  score            REAL NOT NULL,
  failed           INTEGER NOT NULL DEFAULT 0,
  display          TEXT NOT NULL,             -- short human summary, e.g. "4/6*"
  first_message_id TEXT NOT NULL,
  posted_at        INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_key, puzzle_id)
);

-- Where each result was pasted. v1 visibility: a server sees results pasted in it.
CREATE TABLE sightings (
  user_id    TEXT NOT NULL,
  game_key   TEXT NOT NULL,
  puzzle_id  TEXT NOT NULL,
  guild_id   TEXT NOT NULL,
  message_id TEXT NOT NULL,
  posted_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_key, puzzle_id, guild_id)
);
CREATE INDEX sightings_guild_game_time ON sightings (guild_id, game_key, posted_at);
CREATE INDEX sightings_guild_game_puzzle ON sightings (guild_id, game_key, puzzle_id);

-- Known membership: written by ingestion in v1, read by cross-server visibility in v2.
CREATE TABLE memberships (
  user_id    TEXT NOT NULL,
  guild_id   TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  PRIMARY KEY (user_id, guild_id)
);
CREATE INDEX memberships_guild ON memberships (guild_id);

-- v2: per-user sharing preference.
CREATE TABLE users (
  user_id       TEXT PRIMARY KEY,
  share_opt_out INTEGER NOT NULL DEFAULT 0
);

-- Current crown holders, so removal never needs to list server members.
CREATE TABLE crowns (
  guild_id   TEXT NOT NULL,
  game_key   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  puzzle_id  TEXT NOT NULL,
  awarded_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, game_key, user_id)
);

-- One row per summary period. Makes summaries idempotent under at-least-once delivery.
CREATE TABLE runs (
  guild_id   TEXT NOT NULL,
  game_key   TEXT NOT NULL,
  period     TEXT NOT NULL,                   -- local date of the reset, "YYYY-MM-DD"
  status     TEXT NOT NULL CHECK (status IN ('pending', 'done')),
  puzzle_id  TEXT,                            -- puzzle this period summarized (NULL = nobody played)
  message_id TEXT,                            -- summary message, once posted
  warning    TEXT,                            -- problem shown in the summary (e.g. role hierarchy)
  lease_until INTEGER,                        -- a consumer is working on this run until then
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, game_key, period)
);
CREATE INDEX runs_status ON runs (status, updated_at);
