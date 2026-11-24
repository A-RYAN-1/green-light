import { describe, expect, it } from "vitest";
import { productOf } from "../src/sources/forge-api.js";

describe("productOf", () => {
  it("reads the product from the install ARI", () => {
    expect(productOf({ installContext: "ari:cloud:confluence::site/0b5d1c1e-0000-4000-8000-000000000000" })).toBe("confluence");
    expect(productOf({ installContext: "ari:cloud:jira::site/0b5d1c1e-0000-4000-8000-000000000000" })).toBe("jira");
  });
  it("is undefined without an ARI", () => {
    expect(productOf({}, undefined)).toBeUndefined();
  });
});
