// Registers the bot's slash commands with Discord.
//   npm run register              -> global commands (all servers)
//   npm run register -- <guildId> -> one server only (handy while testing)
import { COMMANDS } from "../src/discord/commands.ts";
import { requireSetting } from "./env.ts";

const applicationId = requireSetting("DISCORD_APPLICATION_ID");
const token = requireSetting("DISCORD_BOT_TOKEN");
const guildId = process.argv[2];

const path = guildId
  ? `/applications/${applicationId}/guilds/${guildId}/commands`
  : `/applications/${applicationId}/commands`;

const res = await fetch(`https://discord.com/api/v10${path}`, {
  method: "PUT",
  headers: {
    Authorization: `Bot ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "DiscordBot (https://github.com/gigazelle/daily-crown, 0.1.0)",
  },
  body: JSON.stringify(COMMANDS),
});

if (!res.ok) {
  console.error(`Registration failed: ${res.status} ${await res.text()}`);
  process.exit(1);
}
const registered = (await res.json()) as { name: string }[];
console.log(`Registered ${registered.map((c) => `/${c.name}`).join(", ")} ${guildId ? `in server ${guildId}` : "globally"}.`);
