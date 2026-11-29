// Whether the bot can hand out a crown role. That depends on the bot's
// server-wide Manage Roles permission and its role position, not on channel
// permissions. (An interaction's app_permissions is channel-scoped, and there
// the same bit means the channel's "Manage Permissions", which categories
// often deny to @everyone.)

import type { APIGuildMember, APIRole } from "discord-api-types/v10";
import { PermissionFlagsBits } from "./constants";
import type { DiscordClient } from "./rest";

export type RoleAssignability = "ok" | "no-manage-roles" | "above-bot" | "managed" | "unknown-role";

export interface BotGuildAccess {
  /** Server-wide Manage Roles (or Administrator). */
  manageRoles: boolean;
  /** Name of the bot's highest role, for "drag my role above it" hints. */
  topRoleName: string | null;
  check(roleId: string): RoleAssignability;
}

export function computeBotAccess(
  guildId: string,
  roles: readonly APIRole[],
  member: Pick<APIGuildMember, "roles">,
): BotGuildAccess {
  const byId = new Map(roles.map((r) => [r.id, r]));
  const mine = [guildId, ...member.roles].map((id) => byId.get(id)).filter((r): r is APIRole => r !== undefined);

  let perms = 0n;
  for (const r of mine) perms |= BigInt(r.permissions);
  const admin = (perms & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator;
  const manageRoles = admin || (perms & PermissionFlagsBits.ManageRoles) === PermissionFlagsBits.ManageRoles;
  const top = mine.filter((r) => r.id !== guildId).sort((a, b) => b.position - a.position)[0] ?? null;

  return {
    manageRoles,
    topRoleName: top?.name ?? null,
    check(roleId) {
      const role = byId.get(roleId);
      if (!role) return "unknown-role";
      if (role.managed) return "managed";
      if (!manageRoles) return "no-manage-roles";
      // Even Administrator can't assign a role at or above its own highest role.
      if (!top || role.position >= top.position) return "above-bot";
      return "ok";
    },
  };
}

/** Looks up the bot's access in a server. Returns null if Discord can't be asked. */
export async function fetchBotAccess(
  discord: DiscordClient,
  guildId: string,
  botUserId: string,
): Promise<BotGuildAccess | null> {
  try {
    const [roles, member] = await Promise.all([
      discord.getGuildRoles(guildId),
      discord.getGuildMember(guildId, botUserId),
    ]);
    return computeBotAccess(guildId, roles, member);
  } catch (e) {
    console.warn("couldn't check bot permissions", e);
    return null;
  }
}

/** A setup hint when the bot can't hand out `roleId`, or null when it can. */
export function crownRoleWarning(access: BotGuildAccess, roleId: string): string | null {
  switch (access.check(roleId)) {
    case "ok":
    case "unknown-role":
      return null;
    case "managed":
      return `<@&${roleId}> is managed by an integration, so I can't assign it.`;
    case "no-manage-roles":
      return `I don't have **Manage Roles** in this server, so I can't hand out <@&${roleId}> yet.`;
    case "above-bot":
      return `I can't hand out <@&${roleId}> yet: drag my **${access.topRoleName ?? "bot"}** role above it in Server Settings → Roles.`;
  }
}
