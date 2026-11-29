import type { APIInteraction } from "discord-api-types/v10";
import { DiscordClient } from "./discord/rest";
import { verifySignature } from "./discord/verify";
import type { AppEnv } from "./env";
import { handleInteraction } from "./interactions/router";
import { ephemeral } from "./interactions/util";
import { dispatch, queueSender } from "./jobs/dispatcher";
import { pollChannels } from "./jobs/poll";
import { summarize } from "./jobs/summarize";
import type { JobMessage } from "./jobs/types";

/** Discord calls allowed per invocation. Workers Free caps external subrequests at 50; keep headroom. */
const DISCORD_BUDGET = 40;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export default {
  /** Discord's HTTP interactions endpoint (slash commands, autocomplete, forms). */
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") return new Response("Daily Crown is running.");
    if (request.method !== "POST" || (url.pathname !== "/" && url.pathname !== "/interactions")) {
      return new Response("Not found", { status: 404 });
    }

    const body = await request.text();
    const valid = await verifySignature(
      env.DISCORD_PUBLIC_KEY,
      request.headers.get("X-Signature-Ed25519"),
      request.headers.get("X-Signature-Timestamp"),
      body,
    );
    if (!valid) return new Response("Bad request signature", { status: 401 });

    let interaction: APIInteraction;
    try {
      interaction = JSON.parse(body) as APIInteraction;
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }

    try {
      // A small budget: interactions only make quick permission lookups.
      const discord = new DiscordClient({ token: env.DISCORD_BOT_TOKEN, budget: 4, maxInlineRetryMs: 500 });
      return json(await handleInteraction(env.DB, interaction, Date.now(), discord));
    } catch (e) {
      console.error("interaction failed", e);
      return json(ephemeral("Something went wrong on my side. Please try again in a minute."));
    }
  },

  /** One cron tick every 15 minutes: fan out poll and summary jobs. */
  async scheduled(controller, env): Promise<void> {
    const outcome = await dispatch(env.DB, queueSender(env.JOBS), controller.scheduledTime);
    console.log("dispatch", outcome);
  },

  /** Queue consumer. max_batch_size is 1, so each job runs in its own invocation and budget. */
  async queue(batch, env): Promise<void> {
    for (const message of batch.messages) {
      const job = message.body as JobMessage;
      const discord = new DiscordClient({ token: env.DISCORD_BOT_TOKEN, budget: DISCORD_BUDGET });
      const nowMs = Date.now();
      try {
        if (job.type === "poll") {
          const outcome = await pollChannels(env.DB, discord, job.channelIds, nowMs);
          console.log("poll", { ...outcome, discordCalls: discord.callsMade });
        } else if (job.type === "summarize") {
          const outcome = await summarize(env.DB, discord, job, nowMs);
          console.log("summarize", { ...job, outcome, discordCalls: discord.callsMade });
        }
        message.ack();
      } catch (e) {
        console.error("job failed", job, e);
        // Back off so a rate limit or a Discord outage has time to clear.
        message.retry({ delaySeconds: Math.min(60 * 2 ** message.attempts, 600) });
      }
    }
  },
} satisfies ExportedHandler<AppEnv, JobMessage>;
