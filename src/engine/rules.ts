import type {
  Build,
  Deployment,
  Environment,
  Finding,
  Release,
  WorkItem,
} from "./model.js";

const ENV_ORDER: Environment[] = ["development", "testing", "staging", "production"];

/** Latest record by updatedAt, ties broken by id so the result never depends on input order. */
function latest<T extends { id: string; updatedAt: string }>(records: T[]): T | undefined {
  let best: T | undefined;
  for (const r of records) {
    if (
      best === undefined ||
      r.updatedAt > best.updatedAt ||
      (r.updatedAt === best.updatedAt && r.id > best.id)
    ) {
      best = r;
    }
  }
  return best;
}

function reached(deployments: Deployment[], target: Environment): boolean {
  const need = ENV_ORDER.indexOf(target);
  return deployments.some(
    (d) => d.state === "successful" && ENV_ORDER.indexOf(d.environment) >= need,
  );
}

export function itemFindings(item: WorkItem, release: Release): Finding[] {
  const out: Finding[] = [];
  if (item.evidenceError !== undefined) {
    // Never guess from missing evidence: the item is amber, with the reason, so the release cannot be green.
    out.push({
      rule: "evidence-unreadable",
      severity: "amber",
      itemKey: item.key,
      message: `${item.key}: pull requests, builds and deployments could not be read (${item.evidenceError}); reload to retry`,
      url: item.url,
    });
    return out;
  }
  const merged = item.pullRequests.filter((p) => p.state === "merged");
  // Sorted by id, then url and title, so equal ids (real data has none, generated data can) never make the findings depend on input order.
  const unmerged = item.pullRequests
    .filter((p) => p.state === "open" || p.state === "draft")
    .sort((a, b) => a.id.localeCompare(b.id) || a.url.localeCompare(b.url) || a.title.localeCompare(b.title));

  if (item.status === "done") {
    for (const pr of unmerged) {
      out.push({
        rule: "done-pr-not-merged",
        severity: "red",
        itemKey: item.key,
        message: `${item.key} is Done but pull request "${pr.title}" is not merged`,
        url: pr.url,
      });
    }
    if (item.pullRequests.length === 0) {
      out.push({
        rule: "done-no-code",
        severity: "amber",
        itemKey: item.key,
        message: `${item.key} is Done with no pull request linked`,
        url: item.url,
      });
    }
  } else if (merged.length > 0) {
    out.push({
      rule: "merged-not-done",
      severity: "amber",
      itemKey: item.key,
      message: `${item.key} has merged code but is not Done in Jira`,
      url: item.url,
    });
  } else {
    // Unfinished work in the release with nothing merged: not shippable as it stands.
    out.push({
      rule: "not-done",
      severity: "amber",
      itemKey: item.key,
      message: `${item.key} is not Done (status ${item.statusName ?? (item.status === "todo" ? "To Do" : "In Progress")}) and has no merged code`,
      url: item.url,
    });
  }

  const build: Build | undefined = latest(item.builds);
  if (build?.state === "failed") {
    out.push({
      rule: "build-failed",
      severity: "red",
      itemKey: item.key,
      message: `${item.key}: latest build "${build.name}" failed`,
      url: build.url,
    });
  } else if (build?.state === "in_progress") {
    out.push({
      rule: "build-running",
      severity: "amber",
      itemKey: item.key,
      message: `${item.key}: latest build "${build.name}" is still running`,
      url: build.url,
    });
  }

  if (merged.length > 0) {
    const target = release.policy.preReleaseEnvironment;
    const lastDeploy = latest(item.deployments);
    if (lastDeploy && (lastDeploy.state === "failed" || lastDeploy.state === "rolled_back")) {
      out.push({
        rule: "deployment-failed",
        severity: "red",
        itemKey: item.key,
        message: `${item.key}: latest deployment to ${lastDeploy.environment} ${lastDeploy.state === "failed" ? "failed" : "was rolled back"}`,
        url: lastDeploy.url,
      });
    } else if (!reached(item.deployments, target)) {
      out.push({
        rule: "not-deployed",
        severity: "amber",
        itemKey: item.key,
        message: `${item.key} is merged but has not reached ${target}`,
        url: item.url,
      });
    }
  }

  if (item.owner && release.releaseDate && item.owner.awayDays.includes(release.releaseDate)) {
    out.push({
      rule: "owner-away",
      severity: "amber",
      itemKey: item.key,
      message: `${item.key}: owner ${item.owner.displayName} is away on release day ${release.releaseDate}`,
      url: item.url,
    });
  }

  return out;
}

export function releaseFindings(release: Release): Finding[] {
  const out: Finding[] = [];
  if (release.items.length === 0) {
    out.push({
      rule: "empty-release",
      severity: "amber",
      message: `Release ${release.name} has no work items`,
      url: release.url,
    });
  }
  if (release.policy.requireRunbook) {
    const docs = [...release.documents, ...release.items.flatMap((i) => i.documents)];
    if (!docs.some((d) => d.kind === "runbook")) {
      out.push({
        rule: "no-runbook",
        severity: "red",
        message: `Release ${release.name} has no rollback runbook linked`,
        url: release.url,
      });
    }
  }
  return out;
}
