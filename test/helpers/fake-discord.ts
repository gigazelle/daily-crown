import type { APIMessage } from "discord-api-types/v10";
import { DiscordClient } from "../../src/discord/rest";

const DISCORD_EPOCH = 1420070400000n;
let counter = 0n;

/** A unique snowflake for a moment in time. */
export function snowflakeAt(ms: number): string {
  counter = (counter + 1n) % 4096n;
  return ((BigInt(ms) - DISCORD_EPOCH) << 22n | counter).toString();
}

export function message(opts: {
  at: string | number;
  userId: string;
  content: string;
  bot?: boolean;
  type?: number;
}): APIMessage {
  const ms = typeof opts.at === "number" ? opts.at : Date.parse(opts.at);
  return {
    id: snowflakeAt(ms),
    channel_id: "",
    type: opts.type ?? 0,
    content: opts.content,
    author: { id: opts.userId, username: `user${opts.userId}`, bot: opts.bot } as APIMessage["author"],
    timestamp: new Date(ms).toISOString(),
  } as APIMessage;
}

export interface RoleCall {
  method: "PUT" | "DELETE";
  guildId: string;
  userId: string;
  roleId: string;
}

/** In-memory stand-in for the slice of the Discord REST API the bot uses. */
export class FakeDiscord {
  readonly channels = new Map<string, APIMessage[]>();
  readonly posted: { channelId: string; body: any }[] = [];
  readonly roleCalls: RoleCall[] = [];
  /** Make role calls fail, e.g. { status: 403, code: 50013 }. */
  roleError: { status: number; code: number; userId?: string } | null = null;
  /** Make channel reads fail for these channels. */
  readonly brokenChannels = new Set<string>();
  /** Server roles returned by GET /guilds/:id/roles. */
  roles: { id: string; name: string; position: number; permissions: string; managed: boolean }[] = [];
  /** Members returned by GET /guilds/:id/members/:user (missing = 404 Unknown Member). */
  readonly members = new Map<string, { roles: string[] }>();
  calls = 0;

  add(channelId: string, ...messages: APIMessage[]): void {
    const list = this.channels.get(channelId) ?? [];
    list.push(...messages.map((m) => ({ ...m, channel_id: channelId })));
    this.channels.set(channelId, list);
  }

  client(budget = 40): DiscordClient {
    return new DiscordClient({ token: "test", budget, fetch: this.fetch });
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.calls++;
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace(/^\/api\/v10/, "");
    const method = init?.method ?? "GET";
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/channels\/(\d+)\/messages$/))) {
      const channelId = m[1]!;
      if (this.brokenChannels.has(channelId)) return json({ code: 50001, message: "Missing Access" }, 403);
      if (method === "GET") {
        const after = BigInt(url.searchParams.get("after") ?? "0");
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const page = (this.channels.get(channelId) ?? [])
          .filter((msg) => BigInt(msg.id) > after)
          .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
          .slice(0, limit)
          .reverse(); // Discord returns newest first
        return json(page);
      }
      if (method === "POST") {
        const body = JSON.parse(String(init?.body));
        this.posted.push({ channelId, body });
        return json({ id: snowflakeAt(Date.now()), channel_id: channelId, ...body });
      }
    }

    if ((m = path.match(/^\/guilds\/(\d+)\/members\/(\d+)\/roles\/(\d+)$/)) && (method === "PUT" || method === "DELETE")) {
      const [, guildId, userId, roleId] = m as unknown as [string, string, string, string];
      if (this.roleError && (!this.roleError.userId || this.roleError.userId === userId)) {
        return json({ code: this.roleError.code, message: "error" }, this.roleError.status);
      }
      this.roleCalls.push({ method, guildId, userId, roleId });
      return new Response(null, { status: 204 });
    }

    if (method === "GET" && /^\/guilds\/[^/]+\/roles$/.test(path)) return json(this.roles);
    if (method === "GET" && (m = path.match(/^\/guilds\/[^/]+\/members\/([^/]+)$/))) {
      const member = this.members.get(m[1]!);
      return member ? json({ user: { id: m[1] }, ...member }) : json({ code: 10007, message: "Unknown Member" }, 404);
    }

    return json({ code: 0, message: `unhandled ${method} ${path}` }, 404);
  };
}
