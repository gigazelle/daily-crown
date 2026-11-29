# Daily Crown

A Discord bot that reads the daily-puzzle results people paste into a channel (Wordle, Connections, Strands, the NYT Mini, or your own games) and posts an end-of-day summary at each game's reset time. The day's winner gets a crown role until the next reset.

It runs entirely on Cloudflare's free tier: Workers, D1 and Queues.

```
👑 Wordle 1,234: the crown goes to @alice and @dave!
┌ Wordle 1,234 results ──────────
│ 👑 @alice — 3/6
│ 👑 @dave — 3/6
│  3. @bob — 4/6*
│  4. @carol — X/6
└ 4 players · 2026-11-28
```

## How it works

Workers can't hold Discord's live Gateway connection, so the bot works in two parts:

- **Slash commands** arrive as signed HTTP requests to the Worker's `/interactions` endpoint.
- **A cron every 15 minutes** reads new messages in each server's puzzle channel through the REST API, parses any shares, and stores results in D1. When a game's reset time passes, a summary job posts the results and moves the crown role.

All work fans out through a queue (one job per message), so each job gets its own CPU and subrequest budget on the free tier.

Results are stored **once per player per puzzle**, keyed by puzzle number rather than by time window. The first paste wins, so replaying for a better score doesn't count. A separate table records which servers each result was pasted in. Today a server only shows results pasted in that server. The data model is ready for cross-server sharing, a planned v2 feature: a result pasted in one server would also show in other servers you share with the bot.

## Setup

You need Node 20+ and a Cloudflare account.

### 1. Create the Discord application

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application.
2. Under **Bot**: reset and copy the **token**, and enable **Message Content Intent**. The bot reads pasted text, and this intent is required even over REST.
3. Under **General Information**, copy the **Application ID** and **Public Key**.

> Bots in 100 or more servers need Discord's approval for the Message Content intent.

### 2. Give this project its own Cloudflare credentials

Wrangler loads a `.env` file from this folder, and an API token there takes precedence over `wrangler login`. So this project can use a different Cloudflare account from anything else on your machine. Don't run `wrangler login` here.

1. In the Cloudflare account for this bot, create an API token: **My Profile → API Tokens → Create Token → Edit Cloudflare Workers**.
   - Add the permissions **Account → D1 → Edit** and **Account → Queues → Edit**.
   - Set **Account Resources** to only this account.
2. Copy `.env.example` to `.env` and fill in the token and the account ID (shown on the account's Workers & Pages page).
3. Check it: `npx wrangler whoami` should show this account and say you're using an API token.

### 3. Create the Cloudflare resources and deploy

```sh
npm install
npx wrangler d1 create daily-crown        # answer "No" if asked to edit the config; paste the database_id into wrangler.jsonc yourself
npx wrangler queues create daily-crown-jobs
npm run db:migrate:remote
```

Set `DISCORD_APPLICATION_ID` and `DISCORD_PUBLIC_KEY` under `vars` in `wrangler.jsonc`, then deploy and add the bot token:

```sh
npm run deploy                            # first deploy may ask you to pick a workers.dev subdomain
npx wrangler secret put DISCORD_BOT_TOKEN
```

### 4. Connect Discord to the Worker

1. In the portal, set **Interactions Endpoint URL** to `https://daily-crown.<subdomain>.workers.dev/interactions`. Discord sends a signed test request to verify it.
2. Copy `.dev.vars.example` to `.dev.vars` and fill it in. The scripts read it.
3. Run `npm run gateway-once`. Discord requires a bot to connect to its Gateway once before it can send messages; you only do this once.
4. Run `npm run register` to register the slash commands for every server. `npm run register -- <guildId>` registers them in one server only. Don't do both, or that server shows each command twice.
5. Invite the bot. This URL requests View Channel, Send Messages, Embed Links, Read Message History and Manage Roles:

   ```
   https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=268520448
   ```

## Using it

Admin commands require **Manage Server** by default. You can change who can use them in Server Settings → Integrations.

| Command | What it does |
| --- | --- |
| `/crown-config channel` | Run it in your puzzle channel. The bot reads pastes there, starting from the last 24 hours. |
| `/crown-config game add` | Track a built-in game, with a daily reset time (`HH:MM` on a 15-minute mark), a timezone and an optional crown role. |
| `/crown-config game custom` | Track your own game with a regex (opens a form). |
| `/crown-config game remove` / `list` | Stop tracking a game, or list tracked games. |
| `/crown standings` | Results so far today (only you see the reply). |
| `/crown test` | Paste a share to see how the bot reads it. |

**Crown roles.** The bot needs **Manage Roles** server-wide, and its own role must sit *above* the crown role in Server Settings → Roles. `/crown-config game add` warns when either is missing, and so does the summary if a role change fails. Channel permission overrides don't matter here. Ties share the crown, and if everyone failed, nobody gets it.

**Summary timing.** A summary posts within 15 minutes after the reset time. If nobody played, nothing is posted, but yesterday's crown still comes off.

### Built-in games

| Game | Score | Wins |
| --- | --- | --- |
| Wordle | guesses (`X/6` = failed) | fewest |
| Connections | mistakes (4 = failed) | fewest |
| Strands | hints (💡) | fewest |
| NYT Mini | solve time | fastest |
| RNGdle | EP from your daily roll | most |
| Minellion | blocks dug | most |
| Krillion | points (700 max) | most |

RNGdle lines show the roll, its tier and the EP, like `👑 @alice — 🎲 512642 ⬜ 4,111 EP`. RNGdle shares have no puzzle number, so a roll counts for the server's day it was posted in (from one reset to the next).

> **The share formats are drafts** (except RNGdle, Minellion and Krillion, which were built from real pastes). They were written from memory and haven't been checked against real pastes. If your shares don't parse, add real samples to [test/fixtures/shares.ts](test/fixtures/shares.ts) and adjust the preset in [src/games/presets/](src/games/presets/).

### Custom games

A custom game is a regex with named groups:

- `(?<puzzle>…)`: the puzzle number or date (required)
- `(?<score>…)`: the score, for **number** or **time** scoring

Alternatively, **count** scoring counts an emoji or text in the share, like 💡.

Regexes are matched case-insensitively with the `u` flag, so emoji work as single characters. The emoji variation selector (U+FE0F) and Discord spoiler bars (`||`) are stripped before matching. The form tests your regex against a sample paste before saving.

Nested repetition like `(a+)+` is rejected, because it can hang the bot.

Example: `Bandle #(?<puzzle>\d+) (?<score>\d|x)/6`, with number scoring, lower wins, and `x` as the fail text.

## Limits (to fit the free tier)

- 10 games per server.
- Each poll job reads up to 25 channels, using at most 40 Discord calls (Workers Free allows 50 per invocation).
- Writes are grouped into D1 batches (Workers Free allows 50 D1 queries per invocation, and a batch counts as one).
- A channel that fails 10 polls in a row (e.g. the bot lost access) is paused until `/crown-config channel` is run again.

If you outgrow the free tier, Workers Paid ($5/month) raises these limits without code changes.

## Development

```sh
npm run check       # typecheck + tests (Vitest inside the Workers runtime, with a real local D1)
npm run smoke       # start the Worker on a free port, check it responds, shut it down
npm run inspect     # live status of every server: polling, games, recent summaries, crown-role problems
npm run db:migrate:local
npm run dev         # local Worker on http://localhost:8787
```

`npm run inspect -- --local` reads the local database instead of the live one.

With `npm run dev` running, trigger a cron tick with:

```sh
curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"
```

Code map:

- [src/games/](src/games/): share parsing, presets, custom games, ranking
- [src/jobs/](src/jobs/): dispatcher, poll, summarize, crown
- [src/interactions/](src/interactions/): slash commands
- [src/discord/](src/discord/): REST client, request signing, permission checks, command definitions
- [src/db/queries.ts](src/db/queries.ts): all SQL
- [migrations/](migrations/): schema
