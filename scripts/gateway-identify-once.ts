// Discord requires a bot to connect to the Gateway and identify at least once
// before it can send messages. The Worker never holds a Gateway connection, so
// run this once after creating the bot:  npm run gateway-once
import WebSocket from "ws";
import { requireSetting } from "./env.ts";

const token = requireSetting("DISCORD_BOT_TOKEN");
const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
let heartbeat: NodeJS.Timeout | undefined;

const timeout = setTimeout(() => {
  console.error("Timed out waiting for READY.");
  process.exit(1);
}, 20_000);

ws.on("message", (raw) => {
  const payload = JSON.parse(raw.toString()) as { op: number; t?: string; d?: any };
  if (payload.op === 10) {
    heartbeat = setInterval(() => ws.send(JSON.stringify({ op: 1, d: null })), payload.d.heartbeat_interval);
    ws.send(
      JSON.stringify({
        op: 2,
        d: { token, intents: 0, properties: { os: process.platform, browser: "daily-crown", device: "daily-crown" } },
      }),
    );
  } else if (payload.op === 0 && payload.t === "READY") {
    console.log(`Identified as ${payload.d.user.username}. The bot can now send messages; you won't need this again.`);
    clearTimeout(timeout);
    clearInterval(heartbeat);
    ws.close(1000);
  } else if (payload.op === 9) {
    console.error("Discord rejected the session. Check DISCORD_BOT_TOKEN.");
    process.exit(1);
  }
});

ws.on("close", (code) => {
  clearInterval(heartbeat);
  if (code === 4004) {
    console.error("Authentication failed. Check DISCORD_BOT_TOKEN.");
    process.exit(1);
  }
});
ws.on("error", (e) => {
  console.error("Gateway error:", e.message);
  process.exit(1);
});
