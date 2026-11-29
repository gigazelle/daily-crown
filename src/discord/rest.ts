import type {
  APIGuildMember,
  APIMessage,
  APIRole,
  RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";

const API_BASE = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://github.com/gigazelle/daily-crown, 0.1.0)";

export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(`Discord API ${status}${code ? ` (code ${code})` : ""}: ${message}`);
    this.name = "DiscordApiError";
  }
}

/** Thrown before a call that would exceed this invocation's subrequest budget. */
export class BudgetExceededError extends Error {
  constructor() {
    super("Discord subrequest budget for this invocation is used up");
    this.name = "BudgetExceededError";
  }
}

/** Discord JSON error codes we react to. */
export const DiscordErrorCode = {
  UnknownChannel: 10003,
  UnknownGuild: 10004,
  UnknownMember: 10007,
  UnknownRole: 10011,
  MissingAccess: 50001,
  MissingPermissions: 50013,
} as const;

export interface DiscordClientOptions {
  token: string;
  /** Max Discord calls this client may make. Workers Free allows 50 external subrequests per invocation. */
  budget?: number;
  /** Sleep and retry once on 429 when Discord asks for at most this long (wall time, not CPU). */
  maxInlineRetryMs?: number;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

export class DiscordClient {
  private readonly token: string;
  private readonly budget: number;
  private readonly maxInlineRetryMs: number;
  private readonly fetcher: typeof fetch;
  private calls = 0;

  constructor(opts: DiscordClientOptions) {
    this.token = opts.token;
    this.budget = opts.budget ?? 40;
    this.maxInlineRetryMs = opts.maxInlineRetryMs ?? 2000;
    this.fetcher = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  get callsMade(): number {
    return this.calls;
  }

  get remaining(): number {
    return this.budget - this.calls;
  }

  async request<T>(method: string, path: string, body?: unknown, auditReason?: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (this.calls >= this.budget) throw new BudgetExceededError();
      this.calls++;

      const headers: Record<string, string> = {
        Authorization: `Bot ${this.token}`,
        "User-Agent": USER_AGENT,
      };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (auditReason) headers["X-Audit-Log-Reason"] = encodeURIComponent(auditReason);

      const res = await this.fetcher(API_BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { retry_after?: number };
        const retryAfterMs = Math.ceil(
          (data.retry_after ?? Number(res.headers.get("Retry-After") ?? "1")) * 1000,
        );
        if (attempt === 0 && retryAfterMs <= this.maxInlineRetryMs) {
          await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
          continue;
        }
        throw new DiscordApiError(429, undefined, "rate limited", retryAfterMs);
      }

      if (res.status === 204) return undefined as T;
      const text = await res.text();
      const data = text ? (JSON.parse(text) as unknown) : undefined;
      if (!res.ok) {
        const err = (data ?? {}) as { code?: number; message?: string };
        throw new DiscordApiError(res.status, err.code, err.message ?? res.statusText);
      }
      return data as T;
    }
  }

  /** Up to `limit` messages after `afterId`, sorted oldest first. */
  async getMessagesAfter(channelId: string, afterId: string, limit = 100): Promise<APIMessage[]> {
    const messages = await this.request<APIMessage[]>(
      "GET",
      `/channels/${channelId}/messages?after=${afterId}&limit=${limit}`,
    );
    return messages.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  }

  createMessage(channelId: string, payload: RESTPostAPIChannelMessageJSONBody): Promise<APIMessage> {
    return this.request<APIMessage>("POST", `/channels/${channelId}/messages`, payload);
  }

  getGuildRoles(guildId: string): Promise<APIRole[]> {
    return this.request<APIRole[]>("GET", `/guilds/${guildId}/roles`);
  }

  getGuildMember(guildId: string, userId: string): Promise<APIGuildMember> {
    return this.request<APIGuildMember>("GET", `/guilds/${guildId}/members/${userId}`);
  }

  addRole(guildId: string, userId: string, roleId: string, reason: string): Promise<void> {
    return this.request<void>("PUT", `/guilds/${guildId}/members/${userId}/roles/${roleId}`, undefined, reason);
  }

  removeRole(guildId: string, userId: string, roleId: string, reason: string): Promise<void> {
    return this.request<void>("DELETE", `/guilds/${guildId}/members/${userId}/roles/${roleId}`, undefined, reason);
  }
}
