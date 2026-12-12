import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let userResult: () => Promise<unknown>;
let appResult: () => Promise<unknown>;

vi.mock("@forge/api", () => ({
  assumeTrustedRoute: (u: string) => u,
  asUser: () => ({ requestJira: async () => { calls.push("user"); return userResult(); } }),
  asApp: () => ({ requestJira: async () => { calls.push("app"); return appResult(); } }),
}));

import { forgeJiraApi } from "../src/sources/forge-api.js";

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const status = (n: number) => ({ ok: false, status: n, json: async () => ({}) });

beforeEach(() => {
  calls.length = 0;
  appResult = async () => ok({ from: "app" });
});

describe("forgeJiraApi authority", () => {
  it("answers as the user when the user may read", async () => {
    userResult = async () => ok({ from: "user" });
    expect(await forgeJiraApi().getJson("/rest/x")).toEqual({ from: "user" });
    expect(calls).toEqual(["user"]);
  });

  it("never retries a 403 as the app", async () => {
    userResult = async () => status(403);
    await expect(forgeJiraApi().getJson("/rest/x")).rejects.toThrow("Jira 403");
    expect(calls).toEqual(["user"]);
  });

  it("uses the app only when there is no user token", async () => {
    userResult = async () => status(401);
    expect(await forgeJiraApi().getJson("/rest/x")).toEqual({ from: "app" });
    expect(calls).toEqual(["user", "app"]);
  });

  it("uses the app when no user context exists", async () => {
    userResult = async () => { throw new Error("AUTH_TYPE_UNAVAILABLE"); };
    expect(await forgeJiraApi().getJson("/rest/x")).toEqual({ from: "app" });
    expect(calls).toEqual(["user", "app"]);
  });

  it("does not fall back to the app on another failure", async () => {
    userResult = async () => { throw new Error("network down"); };
    await expect(forgeJiraApi().getJson("/rest/x")).rejects.toThrow("network down");
    expect(calls).toEqual(["user"]);
  });
});
