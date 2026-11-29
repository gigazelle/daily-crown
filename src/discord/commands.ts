// Slash command definitions. Shared by the interaction router and
// scripts/register-commands.ts, so both always agree on names.

import type {
  RESTPutAPIApplicationCommandsJSONBody,
} from "discord-api-types/v10";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
  InteractionContextType,
} from "./constants";
import { PRESET_CHOICES } from "../games/registry";

/** Permission bit for Manage Server. Admin commands default to it; servers can adjust in Integrations settings. */
const MANAGE_GUILD = String(1 << 5);

const timeOption = {
  type: ApplicationCommandOptionType.String,
  name: "time",
  description: "Daily reset time, 24-hour HH:MM on a 15-minute mark (e.g. 00:00 or 21:30)",
  required: true,
  min_length: 4,
  max_length: 5,
} as const;

const timezoneOption = {
  type: ApplicationCommandOptionType.String,
  name: "timezone",
  description: "Timezone for the reset time, e.g. America/New_York",
  required: true,
  autocomplete: true,
} as const;

const roleOption = {
  type: ApplicationCommandOptionType.Role,
  name: "role",
  description: "Role given to the day's winner(s) until the next reset",
  required: false,
} as const;

const gameOption = {
  type: ApplicationCommandOptionType.String,
  name: "game",
  description: "A game tracked in this server",
  required: true,
  autocomplete: true,
} as const;

const guildOnly = {
  contexts: [InteractionContextType.Guild],
  integration_types: [ApplicationIntegrationType.GuildInstall],
};

export const COMMANDS: RESTPutAPIApplicationCommandsJSONBody = [
  {
    type: ApplicationCommandType.ChatInput,
    name: "crown",
    description: "Daily Crown standings and tools",
    ...guildOnly,
    options: [
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: "standings",
        description: "Results so far for the current day",
        options: [gameOption],
      },
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: "test",
        description: "Paste a share to see how the bot reads it (only you see the reply)",
      },
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: "ping",
        description: "Check that the bot is reachable",
      },
    ],
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "crown-config",
    description: "Configure Daily Crown for this server",
    default_member_permissions: MANAGE_GUILD,
    ...guildOnly,
    options: [
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: "channel",
        description: "Use the current channel for daily puzzle pastes (run it in that channel)",
      },
      {
        type: ApplicationCommandOptionType.SubcommandGroup,
        name: "game",
        description: "Manage tracked games",
        options: [
          {
            type: ApplicationCommandOptionType.Subcommand,
            name: "add",
            description: "Track a built-in game, or update its settings",
            options: [
              {
                type: ApplicationCommandOptionType.String,
                name: "preset",
                description: "Which game",
                required: true,
                choices: PRESET_CHOICES,
              },
              timeOption,
              timezoneOption,
              roleOption,
            ],
          },
          {
            type: ApplicationCommandOptionType.Subcommand,
            name: "custom",
            description: "Track a game with your own regex (opens a form)",
            options: [
              {
                type: ApplicationCommandOptionType.String,
                name: "scoring",
                description: "How the score is read",
                required: true,
                choices: [
                  { name: "Number in the (?<score>…) group", value: "int" },
                  { name: "Time in the (?<score>…) group, like 1:23", value: "time" },
                  { name: "Count an emoji or text, like 💡", value: "count" },
                ],
              },
              {
                type: ApplicationCommandOptionType.String,
                name: "direction",
                description: "Which score wins",
                required: true,
                choices: [
                  { name: "Lower score wins", value: "asc" },
                  { name: "Higher score wins", value: "desc" },
                ],
              },
              timeOption,
              timezoneOption,
              roleOption,
            ],
          },
          {
            type: ApplicationCommandOptionType.Subcommand,
            name: "remove",
            description: "Stop tracking a game",
            options: [gameOption],
          },
          {
            type: ApplicationCommandOptionType.Subcommand,
            name: "list",
            description: "Show the games tracked in this server",
          },
        ],
      },
    ],
  },
];
