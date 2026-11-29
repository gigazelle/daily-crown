import type {
  APIChatInputApplicationCommandGuildInteraction,
  APIInteractionResponse,
  APIModalSubmitGuildInteraction,
} from "discord-api-types/v10";
import {
  ComponentType,
  PermissionFlagsBits,
  TextInputStyle,
} from "../discord/constants";
import { crownRoleWarning, fetchBotAccess } from "../discord/permissions";
import type { DiscordClient } from "../discord/rest";
import { deleteGame, type GameRow, getGame, getGuild, listGames, setGuildChannel, upsertGame } from "../db/queries";
import { type CustomScoring, customGameKey, MAX_REGEX_LENGTH, validateCustomSpec } from "../games/custom";
import { definitionFor, PRESETS } from "../games/registry";
import type { Direction } from "../games/types";
import { isOnQuarterHour, isValidTimeZone, normalizeResetTime } from "../time/schedule";
import { ephemeral, type FlatCommand, hasPermission, modal, modalValues, stringOption } from "./util";

/** Cap per server, to keep polling and summaries inside the free tier. */
export const MAX_GAMES_PER_GUILD = 10;

const REQUIRED_CHANNEL_PERMISSIONS: [bigint, string][] = [
  [PermissionFlagsBits.ViewChannel, "View Channel"],
  [PermissionFlagsBits.ReadMessageHistory, "Read Message History"],
  [PermissionFlagsBits.SendMessages, "Send Messages"],
  [PermissionFlagsBits.EmbedLinks, "Embed Links"],
];

export const CUSTOM_MODAL_PREFIX = "cg";

function scheduleText(game: Pick<GameRow, "reset_time" | "timezone" | "role_id">): string {
  const crown = game.role_id ? `crowning <@&${game.role_id}>` : "no crown role";
  return `daily at **${game.reset_time}** ${game.timezone} (posts within 15 minutes), ${crown}`;
}

/** Validates the time/timezone/role options shared by `game add` and `game custom`. */
function scheduleOptions(
  interaction: APIChatInputApplicationCommandGuildInteraction,
  cmd: FlatCommand,
): { ok: true; time: string; timezone: string; roleId: string | null } | { ok: false; error: string } {
  const time = normalizeResetTime(stringOption(cmd, "time") ?? "");
  if (!time || !isOnQuarterHour(time)) {
    return { ok: false, error: "Time must be 24-hour `HH:MM` on a 15-minute mark, like `00:00`, `07:15` or `21:30`." };
  }
  const timezone = (stringOption(cmd, "timezone") ?? "").trim();
  if (!isValidTimeZone(timezone)) {
    return { ok: false, error: `\`${timezone}\` isn't a timezone I know. Pick one from the list, e.g. \`America/New_York\`.` };
  }

  const roleOpt = cmd.options.get("role");
  const roleId = roleOpt && typeof roleOpt.value === "string" ? roleOpt.value : null;
  if (roleId) {
    if (roleId === interaction.guild_id) return { ok: false, error: "@everyone can't be a crown role." };
    const role = interaction.data.resolved?.roles?.[roleId];
    if (role?.managed) return { ok: false, error: "That role is managed by an integration, so I can't assign it." };
  }
  return { ok: true, time, timezone, roleId };
}

/** Appended to a game's confirmation when its crown role can't be handed out yet. */
async function roleNote(
  discord: DiscordClient,
  interaction: { guild_id: string; application_id: string },
  roleId: string | null,
): Promise<string> {
  if (!roleId) return "";
  const access = await fetchBotAccess(discord, interaction.guild_id, interaction.application_id);
  const warning = access && crownRoleWarning(access, roleId);
  return warning ? `\n⚠️ ${warning}` : "";
}

async function checkCapacity(db: D1Database, guildId: string, gameKey: string): Promise<string | null> {
  const games = await listGames(db, guildId);
  if (games.some((g) => g.game_key === gameKey)) return null;
  return games.length >= MAX_GAMES_PER_GUILD ? `This server already tracks ${MAX_GAMES_PER_GUILD} games, the maximum.` : null;
}

export async function handleChannel(
  db: D1Database,
  discord: DiscordClient,
  interaction: APIChatInputApplicationCommandGuildInteraction,
  nowMs: number,
): Promise<APIInteractionResponse> {
  const perms = interaction.app_permissions;
  const missing = REQUIRED_CHANNEL_PERMISSIONS.filter(([bit]) => !hasPermission(perms, bit)).map(([, name]) => name);
  if (missing.length > 0) {
    return ephemeral(`I'm missing **${missing.join(", ")}** in this channel. Fix the channel's permissions and run this again.`);
  }

  await setGuildChannel(db, interaction.guild_id, interaction.channel.id, nowMs);
  let reply =
    `✅ I'll read daily puzzle pastes from <#${interaction.channel.id}> (starting with the last 24 hours) ` +
    "and post summaries here. Next: `/crown-config game add`.";
  // Crown roles need server-wide Manage Roles. app_permissions can't tell us
  // that: it's channel-scoped, where the same bit means "Manage Permissions".
  const access = await fetchBotAccess(discord, interaction.guild_id, interaction.application_id);
  if (access && !access.manageRoles) {
    reply += "\nNote: I don't have **Manage Roles** in this server, so crown roles won't work until I do.";
  }
  return ephemeral(reply);
}

export async function handleGameAdd(
  db: D1Database,
  discord: DiscordClient,
  interaction: APIChatInputApplicationCommandGuildInteraction,
  cmd: FlatCommand,
  nowMs: number,
): Promise<APIInteractionResponse> {
  const guildId = interaction.guild_id;
  if (!(await getGuild(db, guildId))) return ephemeral("Run `/crown-config channel` in your puzzle channel first.");

  const presetKey = stringOption(cmd, "preset") ?? "";
  const def = PRESETS[presetKey];
  if (!def) return ephemeral("Unknown game. Pick one from the list.");

  const sched = scheduleOptions(interaction, cmd);
  if (!sched.ok) return ephemeral(sched.error);
  const full = await checkCapacity(db, guildId, def.key);
  if (full) return ephemeral(full);

  const existing = await getGame(db, guildId, def.key);
  const game: GameRow = {
    guild_id: guildId,
    game_key: def.key,
    kind: "preset",
    spec_json: null,
    reset_time: sched.time,
    timezone: sched.timezone,
    role_id: sched.roleId,
    enabled: 1,
    created_at: existing?.created_at ?? nowMs,
  };
  await upsertGame(db, game, nowMs);
  return ephemeral(
    `✅ ${existing ? "Updated" : "Tracking"} **${def.name}**: summary ${scheduleText(game)}.` +
      (await roleNote(discord, interaction, game.role_id)),
  );
}

/** `game custom` replies with a form; the schedule options ride along in the form's id. */
export async function handleGameCustom(
  interaction: APIChatInputApplicationCommandGuildInteraction,
  cmd: FlatCommand,
): Promise<APIInteractionResponse> {
  const sched = scheduleOptions(interaction, cmd);
  if (!sched.ok) return ephemeral(sched.error);
  const scoring = stringOption(cmd, "scoring") ?? "int";
  const direction = stringOption(cmd, "direction") ?? "asc";

  const customId = [CUSTOM_MODAL_PREFIX, scoring, direction, sched.time, sched.timezone, sched.roleId ?? ""].join("|");
  if (customId.length > 100) return ephemeral("That timezone name is too long. Try a nearby city's zone.");

  const short = TextInputStyle.Short;
  const paragraph = TextInputStyle.Paragraph;
  const input = (
    custom_id: string,
    label: string,
    style: (typeof TextInputStyle)[keyof typeof TextInputStyle],
    required: boolean,
    max: number,
    placeholder?: string,
  ) => ({
    type: ComponentType.ActionRow,
    components: [
      { type: ComponentType.TextInput, custom_id, label, style, required, max_length: max, ...(placeholder ? { placeholder } : {}) },
    ],
  });

  return modal({
    custom_id: customId,
    title: "Custom game",
    components: [
      input("name", "Game name", short, true, 40, "My Puzzle"),
      input("regex", "Regex with (?<puzzle>…) and (?<score>…)", paragraph, true, MAX_REGEX_LENGTH, "My Puzzle #(?<puzzle>\\d+) (?<score>\\d+)/10"),
      input("sample", "A real pasted share, to test the regex", paragraph, true, 4000),
      input("fail", "Score text that means failed (optional)", short, false, 16, "X"),
      input("count", "Emoji/text to count (count scoring only)", short, false, 16, "💡"),
    ],
  });
}

export async function handleCustomModal(
  db: D1Database,
  discord: DiscordClient,
  interaction: APIModalSubmitGuildInteraction,
  nowMs: number,
): Promise<APIInteractionResponse> {
  const guildId = interaction.guild_id;
  if (!(await getGuild(db, guildId))) return ephemeral("Run `/crown-config channel` in your puzzle channel first.");

  const [, scoring, direction, time, timezone, roleId] = interaction.data.custom_id.split("|");
  const values = modalValues(interaction.data.components);
  const result = validateCustomSpec(
    {
      name: values.get("name"),
      regex: values.get("regex"),
      scoring: scoring as CustomScoring,
      direction: direction as Direction,
      failToken: values.get("fail"),
      countToken: values.get("count"),
    },
    values.get("sample") ?? "",
  );
  if (!result.ok) return ephemeral(`❌ ${result.error}\nNothing was saved. Run \`/crown-config game custom\` again.`);
  if (!time || !timezone || !isOnQuarterHour(time) || !isValidTimeZone(timezone)) return ephemeral("The form expired. Run the command again.");

  const gameKey = customGameKey(guildId, result.spec.name);
  const full = await checkCapacity(db, guildId, gameKey);
  if (full) return ephemeral(full);

  const existing = await getGame(db, guildId, gameKey);
  const game: GameRow = {
    guild_id: guildId,
    game_key: gameKey,
    kind: "custom",
    spec_json: JSON.stringify(result.spec),
    reset_time: time,
    timezone,
    role_id: roleId || null,
    enabled: 1,
    created_at: existing?.created_at ?? nowMs,
  };
  await upsertGame(db, game, nowMs);
  const s = result.sample;
  return ephemeral(
    `✅ ${existing ? "Updated" : "Tracking"} **${result.spec.name}**: summary ${scheduleText(game)}.\n` +
      `Your sample read as puzzle \`${s.puzzleId}\`, score **${s.display}**${s.failed ? " (failed)" : ""}.` +
      (await roleNote(discord, interaction, game.role_id)),
  );
}

export async function handleGameRemove(
  db: D1Database,
  interaction: APIChatInputApplicationCommandGuildInteraction,
  cmd: FlatCommand,
): Promise<APIInteractionResponse> {
  const gameKey = stringOption(cmd, "game") ?? "";
  const game = await getGame(db, interaction.guild_id, gameKey);
  if (!game) return ephemeral("That game isn't tracked here. Use `/crown-config game list` to see what is.");
  await deleteGame(db, interaction.guild_id, gameKey);
  const name = definitionFor(game)?.name ?? gameKey;
  const note = game.role_id ? ` Anyone holding <@&${game.role_id}> keeps it until you remove it.` : "";
  return ephemeral(`🗑️ Stopped tracking **${name}**.${note}`);
}

export async function handleGameList(
  db: D1Database,
  interaction: APIChatInputApplicationCommandGuildInteraction,
): Promise<APIInteractionResponse> {
  const guild = await getGuild(db, interaction.guild_id);
  if (!guild) return ephemeral("Not set up yet. Run `/crown-config channel` in your puzzle channel.");
  const games = await listGames(db, interaction.guild_id);
  const lines = games.map((g) => {
    const name = definitionFor(g)?.name ?? g.game_key;
    return `• **${name}**${g.kind === "custom" ? " (custom)" : ""}: ${scheduleText(g)}`;
  });
  return ephemeral(
    [`Reading pastes from <#${guild.channel_id}>.`, ...(lines.length ? lines : ["No games yet. Add one with `/crown-config game add`."])].join(
      "\n",
    ),
  );
}
