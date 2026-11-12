// Forge implementation of JiraApi. Runs as the viewing user so Jira's own permissions apply.
// Rovo actions can run without a user token ("Authentication Required"); then the app identity
// reads the same site, and the failed attempt is logged so the cause stays visible.
// Named imports: this package is CommonJS, so a default import resolves to the whole module under ESM.
import { asApp, asUser, assumeTrustedRoute } from "@forge/api";
import type { JiraApi } from "./adapter.js";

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
        console.error(`green-light: user request failed for ${path}: ${e instanceof Error ? e.message : String(e)}`);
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
