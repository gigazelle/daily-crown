import { describe, expect, it } from "vitest";
import { computeBotAccess, crownRoleWarning } from "../../src/discord/permissions";

const GUILD = "1";
const role = (id: string, position: number, permissions = 0n, managed = false) => ({
  id,
  name: `role${id}`,
  position,
  permissions: permissions.toString(),
  managed,
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  mentionable: false,
  flags: 0,
});
const MANAGE_ROLES = 1n << 28n;
const ADMIN = 1n << 3n;

describe("computeBotAccess", () => {
  const roles = [role(GUILD, 0), role("bot", 5, MANAGE_ROLES, true), role("low", 2), role("same", 5), role("high", 9), role("integration", 1, 0n, true)];

  it("reads server-wide Manage Roles from the bot's roles", () => {
    expect(computeBotAccess(GUILD, roles, { roles: ["bot"] }).manageRoles).toBe(true);
    expect(computeBotAccess(GUILD, roles, { roles: [] }).manageRoles).toBe(false);
  });

  it("counts @everyone's permissions too", () => {
    const everyoneCan = [role(GUILD, 0, MANAGE_ROLES), role("bot", 5)];
    expect(computeBotAccess(GUILD, everyoneCan, { roles: ["bot"] }).manageRoles).toBe(true);
  });

  it("treats Administrator as Manage Roles, but not as a way past the role order", () => {
    const admin = computeBotAccess(GUILD, [role(GUILD, 0), role("bot", 5, ADMIN), role("high", 9)], { roles: ["bot"] });
    expect(admin.manageRoles).toBe(true);
    expect(admin.check("high")).toBe("above-bot");
  });

  it("only assigns roles strictly below the bot's highest role", () => {
    const access = computeBotAccess(GUILD, roles, { roles: ["bot"] });
    expect(access.check("low")).toBe("ok");
    expect(access.check("same")).toBe("above-bot");
    expect(access.check("high")).toBe("above-bot");
    expect(access.check("integration")).toBe("managed");
    expect(access.check("missing")).toBe("unknown-role");
  });

  it("explains how to fix each problem", () => {
    const access = computeBotAccess(GUILD, roles, { roles: ["bot"] });
    expect(crownRoleWarning(access, "low")).toBeNull();
    expect(crownRoleWarning(access, "high")).toBe(
      "I can't hand out <@&high> yet: drag my **rolebot** role above it in Server Settings → Roles.",
    );
    const noPerms = computeBotAccess(GUILD, roles, { roles: [] });
    expect(crownRoleWarning(noPerms, "low")).toContain("I don't have **Manage Roles**");
  });
});
