import { BudgetExceededError, DiscordApiError, DiscordErrorCode, type DiscordClient } from "../discord/rest";
import { deleteMemberships, getCrownHolders, replaceCrownHolders } from "../db/queries";

export interface CrownOutcome {
  added: string[];
  removed: string[];
  /** Shown in the summary when role changes failed for a fixable reason. */
  warning: string | null;
}

/**
 * Moves a game's crown role from the previous holders to `winners`. It only
 * diffs against the holders stored in D1 (no member listing), and PUT/DELETE
 * role calls are idempotent, so retrying after a failure is safe.
 */
export async function moveCrown(
  db: D1Database,
  discord: DiscordClient,
  opts: { guildId: string; gameKey: string; gameName: string; roleId: string; winners: string[]; puzzleId: string },
  nowMs: number,
): Promise<CrownOutcome> {
  const { guildId, gameKey, roleId, winners } = opts;
  const holders = await getCrownHolders(db, guildId, gameKey);
  const winnerSet = new Set(winners);
  const holderSet = new Set(holders);
  const toRemove = holders.filter((u) => !winnerSet.has(u));
  const toAdd = winners.filter((u) => !holderSet.has(u));

  const outcome: CrownOutcome = { added: [], removed: [], warning: null };
  const goneMembers = new Set<string>();
  let blocked = false;

  const apply = async (userId: string, action: "add" | "remove") => {
    if (blocked) return;
    try {
      const reason = `Daily Crown: ${opts.gameName} ${action === "add" ? "winner" : "new day"}`;
      if (action === "add") await discord.addRole(guildId, userId, roleId, reason);
      else await discord.removeRole(guildId, userId, roleId, reason);
      (action === "add" ? outcome.added : outcome.removed).push(userId);
    } catch (e) {
      if (e instanceof BudgetExceededError) throw e;
      if (!(e instanceof DiscordApiError)) throw e;
      if (e.status === 429) throw e; // let the queue retry later
      if (e.code === DiscordErrorCode.UnknownMember) {
        goneMembers.add(userId);
        return;
      }
      if (e.code === DiscordErrorCode.UnknownRole) {
        outcome.warning = `The crown role for ${opts.gameName} no longer exists. Pick a new one with \`/crown-config game add\`.`;
        blocked = true;
        return;
      }
      if (e.status === 403) {
        outcome.warning =
          `I couldn't update <@&${roleId}>. Give me **Manage Roles** and drag my role above it in Server Settings → Roles.`;
        blocked = true;
        return;
      }
      throw e;
    }
  };

  for (const u of toRemove) await apply(u, "remove");
  for (const u of toAdd) await apply(u, "add");

  await deleteMemberships(db, [...goneMembers], guildId);
  await replaceCrownHolders(db, guildId, gameKey, winners.filter((u) => !goneMembers.has(u)), opts.puzzleId, nowMs);
  return outcome;
}
