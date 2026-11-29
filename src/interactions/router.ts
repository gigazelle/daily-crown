import type {
  APIApplicationCommandAutocompleteGuildInteraction,
  APIChatInputApplicationCommandGuildInteraction,
  APIInteraction,
  APIInteractionResponse,
  APIModalSubmitGuildInteraction,
} from "discord-api-types/v10";
import {
  ApplicationCommandType,
  InteractionResponseType,
  InteractionType,
} from "../discord/constants";
import { listGames } from "../db/queries";
import type { DiscordClient } from "../discord/rest";
import { definitionFor } from "../games/registry";
import {
  CUSTOM_MODAL_PREFIX,
  handleChannel,
  handleCustomModal,
  handleGameAdd,
  handleGameCustom,
  handleGameList,
  handleGameRemove,
} from "./config";
import { handleStandings, handleTestCommand, handleTestModal, TEST_MODAL_ID } from "./crown";
import { autocomplete, ephemeral, flattenCommand } from "./util";

// workerd's Intl lists some zones under legacy CLDR names (e.g. "Asia/Calcutta"),
// though it accepts the modern IANA names too. Offer the names people search for.
const MODERN_ZONE_NAMES: Record<string, string> = {
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

let timeZones: string[] | null = null;

function allTimeZones(): string[] {
  if (!timeZones) {
    const zones = Intl.supportedValuesOf("timeZone").map((z) => MODERN_ZONE_NAMES[z] ?? z);
    timeZones = [...new Set(["UTC", ...zones])].filter((z) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: z });
        return true;
      } catch {
        return false;
      }
    });
  }
  return timeZones;
}

/** Up to 25 zones matching what's typed ("new york" finds America/New_York). */
export function matchTimeZones(query: string): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "_");
  const zones = allTimeZones();
  if (!q) return ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Tokyo", "Australia/Sydney"];
  const starts = zones.filter((z) => z.toLowerCase().split("/").some((part) => part.startsWith(q)));
  const contains = zones.filter((z) => !starts.includes(z) && z.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, 25);
}

function isGuildInteraction<T extends APIInteraction>(i: T): boolean {
  return "guild_id" in i && typeof i.guild_id === "string";
}

async function handleCommand(
  db: D1Database,
  discord: DiscordClient,
  interaction: APIChatInputApplicationCommandGuildInteraction,
  nowMs: number,
): Promise<APIInteractionResponse> {
  const cmd = flattenCommand(interaction.data.name, interaction.data.options);
  switch (cmd.path.join(" ")) {
    case "crown ping":
      return ephemeral("🏓 Pong! I'm up.");
    case "crown test":
      return handleTestCommand();
    case "crown standings":
      return handleStandings(db, interaction, cmd, nowMs);
    case "crown-config channel":
      return handleChannel(db, discord, interaction, nowMs);
    case "crown-config game add":
      return handleGameAdd(db, discord, interaction, cmd, nowMs);
    case "crown-config game custom":
      return handleGameCustom(interaction, cmd);
    case "crown-config game remove":
      return handleGameRemove(db, interaction, cmd);
    case "crown-config game list":
      return handleGameList(db, interaction);
    default:
      return ephemeral("I don't know that command. It may be from an older version; try again in a minute.");
  }
}

async function handleAutocomplete(
  db: D1Database,
  interaction: APIApplicationCommandAutocompleteGuildInteraction,
): Promise<APIInteractionResponse> {
  const cmd = flattenCommand(interaction.data.name, interaction.data.options);
  const typed = cmd.focused ? String(cmd.options.get(cmd.focused)?.value ?? "") : "";

  if (cmd.focused === "timezone") return autocomplete(matchTimeZones(typed).map((z) => ({ name: z, value: z })));
  if (cmd.focused === "game") {
    const q = typed.trim().toLowerCase();
    const games = await listGames(db, interaction.guild_id);
    return autocomplete(
      games
        .map((g) => ({ name: definitionFor(g)?.name ?? g.game_key, value: g.game_key }))
        .filter((c) => !q || c.name.toLowerCase().includes(q) || c.value.includes(q)),
    );
  }
  return autocomplete([]);
}

/**
 * Routes a verified interaction to its handler and returns the response body.
 * `discord` is used for quick permission lookups; Discord expects a reply within 3 s.
 */
export async function handleInteraction(
  db: D1Database,
  interaction: APIInteraction,
  nowMs: number,
  discord: DiscordClient,
): Promise<APIInteractionResponse> {
  if (interaction.type === InteractionType.Ping) return { type: InteractionResponseType.Pong };
  if (!isGuildInteraction(interaction)) return ephemeral("Daily Crown only works inside a server.");

  switch (interaction.type) {
    case InteractionType.ApplicationCommand:
      if (interaction.data.type !== ApplicationCommandType.ChatInput) return ephemeral("Unsupported command type.");
      return handleCommand(db, discord, interaction as APIChatInputApplicationCommandGuildInteraction, nowMs);
    case InteractionType.ApplicationCommandAutocomplete:
      return handleAutocomplete(db, interaction as APIApplicationCommandAutocompleteGuildInteraction);
    case InteractionType.ModalSubmit: {
      const modalInteraction = interaction as APIModalSubmitGuildInteraction;
      const id = modalInteraction.data.custom_id;
      if (id === TEST_MODAL_ID) return handleTestModal(db, modalInteraction);
      if (id.startsWith(`${CUSTOM_MODAL_PREFIX}|`)) return handleCustomModal(db, discord, modalInteraction, nowMs);
      return ephemeral("That form has expired.");
    }
    default:
      return ephemeral("Unsupported interaction.");
  }
}
