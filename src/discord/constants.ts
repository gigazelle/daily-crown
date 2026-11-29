// The Discord constants this bot uses. discord-api-types ships them as CommonJS,
// which doesn't load reliably under workerd's ESM loader, so we import only its
// *types* and define the few runtime values here, typed as its enum members.

import type * as D from "discord-api-types/v10";

export const InteractionType = {
  Ping: 1 as D.InteractionType.Ping,
  ApplicationCommand: 2 as D.InteractionType.ApplicationCommand,
  MessageComponent: 3 as D.InteractionType.MessageComponent,
  ApplicationCommandAutocomplete: 4 as D.InteractionType.ApplicationCommandAutocomplete,
  ModalSubmit: 5 as D.InteractionType.ModalSubmit,
} as const;

export const InteractionResponseType = {
  Pong: 1 as D.InteractionResponseType.Pong,
  ChannelMessageWithSource: 4 as D.InteractionResponseType.ChannelMessageWithSource,
  ApplicationCommandAutocompleteResult: 8 as D.InteractionResponseType.ApplicationCommandAutocompleteResult,
  Modal: 9 as D.InteractionResponseType.Modal,
} as const;

export const ApplicationCommandType = {
  ChatInput: 1 as D.ApplicationCommandType.ChatInput,
} as const;

export const ApplicationCommandOptionType = {
  Subcommand: 1 as D.ApplicationCommandOptionType.Subcommand,
  SubcommandGroup: 2 as D.ApplicationCommandOptionType.SubcommandGroup,
  String: 3 as D.ApplicationCommandOptionType.String,
  Role: 8 as D.ApplicationCommandOptionType.Role,
} as const;

export const ApplicationIntegrationType = {
  GuildInstall: 0 as D.ApplicationIntegrationType.GuildInstall,
} as const;

export const InteractionContextType = {
  Guild: 0 as D.InteractionContextType.Guild,
} as const;

export const ComponentType = {
  ActionRow: 1 as D.ComponentType.ActionRow,
  TextInput: 4 as D.ComponentType.TextInput,
} as const;

export const TextInputStyle = {
  Short: 1 as D.TextInputStyle.Short,
  Paragraph: 2 as D.TextInputStyle.Paragraph,
} as const;

export const MessageFlags = {
  Ephemeral: 64 as D.MessageFlags.Ephemeral,
} as const;

export const PermissionFlagsBits = {
  Administrator: 1n << 3n,
  ManageGuild: 1n << 5n,
  ViewChannel: 1n << 10n,
  SendMessages: 1n << 11n,
  EmbedLinks: 1n << 14n,
  ReadMessageHistory: 1n << 16n,
  ManageRoles: 1n << 28n,
} as const;
