// Rules engine entry point. Pure functions only: no Forge or network calls here.
export const ENGINE_VERSION = "0.1.0";

export * from "./model.js";
export { evaluateRelease, verdictOf } from "./evaluate.js";
export { itemFindings, releaseFindings } from "./rules.js";
