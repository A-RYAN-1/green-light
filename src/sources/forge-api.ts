// Forge implementation of JiraApi. Runs as the viewing user so Jira's own permissions apply.
// Rovo actions can run without a user token ("Authentication Required"); then the app identity
// reads the same site, and the failed attempt is logged so the cause stays visible.
// Named imports: this package is CommonJS, so a default import resolves to the whole module under ESM.
import { asApp, asUser, assumeTrustedRoute } from "@forge/api";
import type { JiraApi } from "./adapter.js";
import type { GraphApi } from "./twg-reader.js";

type Requester = { requestJira: typeof asUser extends () => infer R ? (R extends { requestJira: infer F } ? F : never) : never };

async function get(who: "user" | "app", url: string): Promise<Response> {
  const client = (who === "user" ? asUser() : asApp()) as unknown as Requester;
  return (await client.requestJira(assumeTrustedRoute(url), { headers: { Accept: "application/json" } })) as unknown as Response;
}

export function forgeJiraApi(): JiraApi {
  return {
    async getJson<T>(path: string, query?: Record<string, string>): Promise<T> {
      const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
      const url = `${path}${qs}`;
      let res: Response | undefined;
      try {
        res = await get("user", url);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Scheduled triggers have no user, so asUser always fails this way and the app fallback answers.
        // Logging it filled the 100-line log cap of every digest run and hid the real results.
        if (!msg.includes("AUTH_TYPE_UNAVAILABLE")) console.error(`green-light: user request failed for ${path}: ${msg}`);
      }
      if (!res || res.status === 401 || res.status === 403) {
        if (res) console.error(`green-light: user request got ${res.status} for ${path}`);
        res = await get("app", url);
      }
      if (!res.ok) {
        throw new Error(`Jira ${res.status} for ${path}`);
      }
      return (await res.json()) as T;
    },
  };
}

/** Teamwork Graph as the viewing user (Forge has no app-identity access to the graph). */
export function forgeGraphApi(): GraphApi {
  return {
    async query<T>(operationName: string, query: string, variables: Record<string, unknown>) {
      const client = asUser() as unknown as {
        requestTeamworkGraph: (q: string, v?: unknown, op?: string) => Promise<Response>;
      };
      const res = await client.requestTeamworkGraph(query, variables, operationName);
      if (!res.ok) throw new Error(`Teamwork Graph ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return (await res.json()) as { data?: T; errors?: Array<{ message?: string }> };
    },
  };
}

/** Cloud id from a Forge context: cloudId, or the site ARI in installContext / localId. */
export function cloudIdOf(...contexts: unknown[]): string | undefined {
  for (const c of contexts) {
    const ctx = c as { cloudId?: string; installContext?: string } | undefined;
    if (ctx?.cloudId) return ctx.cloudId;
    const m = /^ari:cloud:[a-z]+::site\/([0-9a-f-]{36})$/.exec(ctx?.installContext ?? "");
    if (m) return m[1];
  }
  return undefined;
}

/** Product of the install a Forge function runs in ("jira", "confluence"), from the installContext ARI. */
export function productOf(...contexts: unknown[]): string | undefined {
  for (const c of contexts) {
    const m = /^ari:cloud:([a-z]+)::/.exec((c as { installContext?: string } | undefined)?.installContext ?? "");
    if (m) return m[1];
  }
  return undefined;
}

type Call = (url: unknown, init?: RequestInit) => Promise<Response>;

function init(method: string, body?: unknown): RequestInit {
  return { method, headers: { Accept: "application/json", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

async function send(res: Response, what: string): Promise<unknown> {
  if (!res.ok) throw new Error(`${what} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? {} : res.json();
}

/** Writes run as the asking user only, so Jira and Confluence permissions decide what is allowed. */
export const forgeWriter = {
  async jira(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
    const c = asUser() as unknown as { requestJira: Call };
    return send(await c.requestJira(assumeTrustedRoute(path), init(method, body)), `Jira ${method} ${path}`);
  },
  async confluence(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
    const c = asUser() as unknown as { requestConfluence: Call };
    return send(await c.requestConfluence(assumeTrustedRoute(path), init(method, body)), `Confluence ${method} ${path}`);
  },
};

/** GL-15: the daily digest has no user, so it reads and writes Confluence as the app. GL-17: and comments on Jira items as the app. */
export const forgeAppWriter = {
  async jira(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
    const c = asApp() as unknown as { requestJira: Call };
    return send(await c.requestJira(assumeTrustedRoute(path), init(method, body)), `Jira ${method} ${path}`);
  },
  async confluence(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<any> {
    const c = asApp() as unknown as { requestConfluence: Call };
    return send(await c.requestConfluence(assumeTrustedRoute(path), init(method, body)), `Confluence ${method} ${path}`);
  },
};
