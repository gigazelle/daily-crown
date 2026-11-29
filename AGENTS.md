# Instructions for coding agents

Read [README.md](README.md) first. It covers setup, commands, the built-in games, the free-tier limits and a code map.

## What this project is

A Discord bot on Cloudflare Workers Free (Workers, D1, Queues). It reads daily-puzzle shares pasted into one channel per server, posts an end-of-day summary per game, and crowns the winner with a role. Keep it inside the free tier and keep it simple.

## Where facts live

Keep each fact in one place and link to it rather than repeating it:

- **README:** setup, commands, games, limits, code map.
- **Code comments:** details of one file. Each preset's share format and scoring rule are at the top of its file in `src/games/presets/`.
- **`migrations/`:** the schema.
- **This file:** working habits and the post-mortem.

## Working on it

- Never commit or push; the maintainer does. Reading git is fine.
- Run `npm run check` (typecheck and tests) before handing off. Don't pipe check commands through `tail` or `head`, which hides the exit code.
- `npm run inspect` shows the live state of every server: polling health, games, recent summaries and crown-role problems. Start there when something didn't post.
- `npm run smoke` starts the Worker on a free port, checks it and shuts it down. If you run `wrangler dev` yourself, check the port is free first: the maintainer's newsletter Worker runs locally on 127.0.0.1:8788. Stopping a backgrounded `wrangler dev` shell leaves its node and workerd processes running, so stop those too, matching on this repo's path.
- Make multi-line edits with the Edit tool. Python string replacements run through a shell heredoc mangled `\n` and backticks.
- Schema changes are new files in `migrations/` (`npx wrangler d1 migrations create daily-crown <name>`). Never edit an applied migration: `0001_init.sql` is live.
- Tests run in the Workers runtime (`npm test`) against a local D1 and a fake Discord API ([test/helpers/fake-discord.ts](test/helpers/fake-discord.ts)), never the network. Tests in one file share a database, so clear tables in `beforeEach`. Pass `DiscordClient` and `JobSender` into code rather than calling `fetch` or the queue directly, so tests can swap them.
- `npm run typecheck` checks both the Worker code and the Node scripts in `scripts/`.
- Import only *types* from `discord-api-types`. Its runtime values are CommonJS and don't load in workerd, so put constants in [src/discord/constants.ts](src/discord/constants.ts).
- Workers Free allows 50 Discord calls and 50 D1 queries per invocation, and a `db.batch()` counts as one query. Batch writes.
- To add a built-in game:
  1. If the share doesn't make clear which score wins or when the game resets, ask the maintainer before looking it up.
  2. Add a preset in `src/games/presets/`, with the real share text and scoring rule in its header comment. Share variants matter: RNGdle's tier line only gains "• Top N%" above COMMON.
  3. Register it in [src/games/registry.ts](src/games/registry.ts).
  4. Put the real paste in [test/fixtures/shares.ts](test/fixtures/shares.ts) and tests in [test/games/presets.test.ts](test/games/presets.test.ts).
  5. Add a row to the README's game table.
  6. After deploying, run `npm run register` so the dropdown shows the new game.

## Post-mortem

When a feature is done, or the maintainer asks for a post-mortem, run these steps:

1. **Token-waste audit.** List where gathering information was expensive in the session:
   - whole-file reads where a targeted read would do
   - slow or failed searches
   - repeated re-derivation
   - throwaway scripts that a tool should have covered
   - facts that should have been one lookup

   Give each a rough cost and its root cause: a missing doc line, a missing or weak script, code that's hard to navigate, or an agent habit.
2. **Classify each fix** as one of these:
   - a doc line, in whichever doc owns that fact (see "Where facts live")
   - code signposting: a doc comment, a rename or a shared helper
   - a new or improved script, in `scripts/` with an npm script
   - a working habit: a line under "Working on it" if it's durable
3. **Fix stale docs now.** If the feature made anything in the README, this file, `.dev.vars.example` or `.env.example` wrong, correct it as part of the post-mortem.
4. **Tooling review.** Propose new or improved scripts, ranked by expected savings, each tied to the waste it removes. Build none without the maintainer's go-ahead.
5. **Update any notes you keep between sessions** with the feature's status and new habits.

Report steps 1, 2 and 4 as ranked lists, not an essay. Do step 3 directly. Other doc and code changes are proposals until they're approved.

The savings exist to keep the project easy to read and bugs easy to spot. Never propose one that means reading less of the code being changed: waste is the cost of looking things up, not the cost of understanding.
