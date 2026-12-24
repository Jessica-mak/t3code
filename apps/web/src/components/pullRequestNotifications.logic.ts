import type {
  ThreadPullRequestKey,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import { latestQaResults, type QaComment } from "./chat/prHappy.logic";

export type PullRequestAlert =
  | { kind: "prChecksFailed" }
  | { kind: "prMerged" }
  | { kind: "prReview"; approved: boolean }
  | { kind: "qaResults"; passed: number; total: number };

export function pullRequestNotificationKey({ host, repository, number }: ThreadPullRequestKey) {
  return JSON.stringify([host.toLowerCase(), repository.toLowerCase(), number]);
}

export function canNotifyPullRequest({
  archived,
  snoozed,
  hidden,
}: {
  archived: boolean;
  snoozed: boolean;
  hidden: boolean;
}) {
  return !archived && !snoozed && !hidden;
}

export function newestPullRequestTarget<T extends { snapshot: ThreadPullRequestSnapshot }>(
  targets: readonly T[],
  previous: ThreadPullRequestSnapshot | undefined,
) {
  let newest: T | undefined;
  let newestAt = previous ? Date.parse(previous.syncedAt) : -Infinity;
  for (const target of targets) {
    const syncedAt = Date.parse(target.snapshot.syncedAt);
    if (syncedAt > newestAt) {
      newest = target;
      newestAt = syncedAt;
    }
  }
  return newest;
}

export function pullRequestAlerts(
  prior: ThreadPullRequestSnapshot | undefined,
  next: ThreadPullRequestSnapshot,
): PullRequestAlert[] {
  if (!prior || next.state === "closed") return [];
  if (next.state === "merged") return prior.state === "merged" ? [] : [{ kind: "prMerged" }];
  const alerts: PullRequestAlert[] = [];
  if (next.checksState === "failing" && prior.checksState !== "failing") {
    alerts.push({ kind: "prChecksFailed" });
  }
  if (
    next.reviewDecision !== prior.reviewDecision &&
    (next.reviewDecision === "approved" || next.reviewDecision === "changes-requested")
  ) {
    alerts.push({ kind: "prReview", approved: next.reviewDecision === "approved" });
  }
  return alerts;
}

export function newerQaResults(comments: ReadonlyArray<QaComment>, after: number) {
  const latest = latestQaResults(comments);
  if (!latest) return null;
  const createdAt = Date.parse(latest.comment.createdAt);
  return createdAt > after
    ? {
        createdAt,
        alert: {
          kind: "qaResults",
          passed: latest.summary.counts.pass,
          total: latest.summary.total,
        } satisfies PullRequestAlert,
      }
    : null;
}
