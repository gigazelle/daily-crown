import type {
  APIApplicationCommandInteractionDataBasicOption,
  APIApplicationCommandInteractionDataOption,
  APIApplicationCommandOptionChoice,
  APIInteractionResponse,
  APIModalInteractionResponseCallbackData,
} from "discord-api-types/v10";
import {
  ApplicationCommandOptionType,
  InteractionResponseType,
  MessageFlags,
  PermissionFlagsBits,
} from "../discord/constants";

export function ephemeral(content: string): APIInteractionResponse {
  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content: content.slice(0, 2000), flags: MessageFlags.Ephemeral, allowed_mentions: { parse: [] } },
  };
}

export function autocomplete(choices: APIApplicationCommandOptionChoice<string>[]): APIInteractionResponse {
  return { type: InteractionResponseType.ApplicationCommandAutocompleteResult, data: { choices: choices.slice(0, 25) } };
}

export function modal(data: APIModalInteractionResponseCallbackData): APIInteractionResponse {
  return { type: InteractionResponseType.Modal, data };
}

export interface FlatCommand {
  /** e.g. ["crown-config", "game", "add"] */
  path: string[];
  options: Map<string, APIApplicationCommandInteractionDataBasicOption>;
  /** Name of the option being typed, for autocomplete. */
  focused: string | null;
}

/** Flattens subcommand groups/subcommands into a path plus a map of leaf options. */
export function flattenCommand(name: string, options: APIApplicationCommandInteractionDataOption[] = []): FlatCommand {
  const path = [name];
  let current = options;
  for (;;) {
    const first = current[0];
    if (
      current.length === 1 &&
      first &&
      (first.type === ApplicationCommandOptionType.Subcommand ||
        first.type === ApplicationCommandOptionType.SubcommandGroup)
    ) {
      path.push(first.name);
      current = (first.options ?? []) as APIApplicationCommandInteractionDataOption[];
      continue;
    }
    break;
  }

  const map = new Map<string, APIApplicationCommandInteractionDataBasicOption>();
  let focused: string | null = null;
  for (const opt of current as APIApplicationCommandInteractionDataBasicOption[]) {
    map.set(opt.name, opt);
    if ("focused" in opt && opt.focused) focused = opt.name;
  }
  return { path, options: map, focused };
}

export function stringOption(cmd: FlatCommand, name: string): string | undefined {
  const opt = cmd.options.get(name);
  return opt && typeof opt.value === "string" ? opt.value : undefined;
}

/** Collects text input values from a modal submit, whatever layout components wrap them. */
export function modalValues(components: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== "object") return;
    const n = node as { custom_id?: unknown; value?: unknown; components?: unknown; component?: unknown };
    if (typeof n.custom_id === "string" && typeof n.value === "string") out.set(n.custom_id, n.value);
    walk(n.components);
    walk(n.component);
  };
  walk(components);
  return out;
}

/** Checks a permission bit in a Discord permission bitfield string. */
export function hasPermission(bitfield: string | undefined, bit: bigint): boolean {
  if (!bitfield) return false;
  const value = BigInt(bitfield);
  const admin = PermissionFlagsBits.Administrator;
  return (value & admin) === admin || (value & bit) === bit;
}
