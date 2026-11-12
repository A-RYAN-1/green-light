// Forge implementation of JiraApi. Runs as the viewing user so Jira's own permissions apply.
import api, { assumeTrustedRoute } from "@forge/api";
import type { JiraApi } from "./adapter.js";

export function forgeJiraApi(): JiraApi {
  return {
    async getJson<T>(path: string, query?: Record<string, string>): Promise<T> {
      const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
      const res = await api.asUser().requestJira(assumeTrustedRoute(`${path}${qs}`), {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        throw new Error(`Jira ${res.status} for ${path}`);
      }
      return (await res.json()) as T;
    },
  };
}
