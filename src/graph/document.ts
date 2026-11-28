// GL-18: the release verdict as one Teamwork Graph document, so Rovo Search and Chat can find it
// without Release Captain. Pure: the app writes the result, this only shapes it.
import type { Release, ReleaseResult } from "../engine/index.js";
import { verdictText } from "../captain/captain.js";

/** The shape setObjects takes for an atlassian:document (docs: Teamwork Graph, setObjects, 2025-08). */
export interface VerdictDocument {
  schemaVersion: "1.0";
  id: string;
  updateSequenceNumber: number;
  displayName: string;
  url: string;
  createdAt: string;
  lastUpdatedAt: string;
  permissions: Array<{ accessControls: Array<{ principals: Array<{ type: "ATLASSIAN_WORKSPACE" }> }> }>;
  "atlassian:document": { type: { category: "document" }; content: { mimeType: "text/plain"; text: string } };
}

/** One stable id per release, so each run replaces the previous document instead of adding one. */
export function documentId(projectKey: string, releaseId: string): string {
  return `green-light:verdict:${projectKey}:${releaseId}`;
}

export function verdictDocument(projectKey: string, release: Release, result: ReleaseResult, checkedAt: string, createdAt: string, url: string): VerdictDocument {
  const text = [
    `Green Light release verdict for ${result.name}, checked ${checkedAt}.`,
    verdictText(result),
    release.releaseDate ? `Planned release date: ${release.releaseDate}.` : "",
  ].filter(Boolean).join("\n");
  return {
    schemaVersion: "1.0",
    id: documentId(projectKey, release.id),
    updateSequenceNumber: Date.parse(checkedAt),
    displayName: `${result.name} release verdict: ${result.verdict}`,
    url,
    createdAt,
    lastUpdatedAt: checkedAt,
    permissions: [{ accessControls: [{ principals: [{ type: "ATLASSIAN_WORKSPACE" }] }] }],
    "atlassian:document": { type: { category: "document" }, content: { mimeType: "text/plain", text } },
  };
}
