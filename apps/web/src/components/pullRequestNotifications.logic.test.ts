import type { ThreadPullRequestSnapshot } from "@t3tools/contracts/threadPullRequest";
import { describe, expect, it } from "vite-plus/test";

import {
  canNotifyPullRequest,
  newerQaResults,
  newestPullRequestTarget,
  pullRequestAlerts,
  pullRequestNotificationKey,
} from "./pullRequestNotifications.logic";

const baseline: ThreadPullRequestSnapshot = {
  state: "open",
  title: "Add notifications",
  headBranch: "feature",
  baseBranch: "main",
  isDraft: false,
  updatedAt: "2026-12-08T13:00:00Z",
  syncedAt: "2026-12-08T13:00:01Z",
  checksState: "pending",
  reviewDecision: "review-required",
};

describe("pull request notification transitions", () => {
  it.each([
    [{ checksState: "failing" }, [{ kind: "prChecksFailed" }]],
    [{ state: "merged", checksState: "failing" }, [{ kind: "prMerged" }]],
    [{ reviewDecision: "approved" }, [{ kind: "prReview", approved: true }]],
    [{ reviewDecision: "changes-requested" }, [{ kind: "prReview", approved: false }]],
    [{ state: "closed", checksState: "failing", reviewDecision: "approved" }, []],
  ] as const)("detects %o once and suppresses the first sighting", (changes, expected) => {
    const next = { ...baseline, ...changes };
    expect(pullRequestAlerts(undefined, next)).toEqual([]);
    expect(pullRequestAlerts(baseline, next)).toEqual(expected);
    expect(pullRequestAlerts(next, next)).toEqual([]);
  });

  it("deduplicates the same PR across linked threads and ignores older copies", () => {
    const first = { host: "GitHub.com", repository: "Org/Repo", number: 3 };
    const second = { host: "github.com", repository: "org/repo", number: 3 };
    expect(pullRequestNotificationKey(first)).toBe(pullRequestNotificationKey(second));
    expect(pullRequestNotificationKey(second)).not.toBe(
      pullRequestNotificationKey({ ...second, number: 4 }),
    );
    const changed = {
      ...baseline,
      syncedAt: "2026-12-08T13:01:01Z",
      checksState: "failing",
    } satisfies ThreadPullRequestSnapshot;
    const targets = [
      { thread: "first", snapshot: changed },
      { thread: "second", snapshot: changed },
      { thread: "third", snapshot: baseline },
    ];
    expect(newestPullRequestTarget(targets, baseline)?.thread).toBe("first");
    expect(newestPullRequestTarget(targets, changed)).toBeUndefined();
  });

  it.each(["archived", "snoozed", "hidden"] as const)("skips %s threads", (reason) => {
    const live = { archived: false, snoozed: false, hidden: false };
    expect(canNotifyPullRequest(live)).toBe(true);
    expect(canNotifyPullRequest({ ...live, [reason]: true })).toBe(false);
  });
});

it("reports the latest new QA result and excludes old results and other comments", () => {
  const qaComment = (createdAt: string, body: string) => ({
    kind: "issue-comment" as const,
    author: null,
    url: null,
    createdAt,
    editedAt: null,
    body,
  });
  const first = qaComment("2026-12-08T13:00:00Z", "## QA round 1\nOverall: 4 passed, 2 failed");
  const second = qaComment(
    "2026-12-08T13:01:00Z",
    "## QA results\nOverall (all 52): 41 passed, 9 failed",
  );
  const other = qaComment("2026-12-08T13:02:00Z", "Thanks for testing!");
  const after = Date.parse(first.createdAt);
  expect(newerQaResults([first, other], after)).toBeNull();
  expect(newerQaResults([other, second, first], after)).toEqual({
    createdAt: Date.parse(second.createdAt),
    alert: { kind: "qaResults", passed: 41, total: 52 },
  });
  expect(newerQaResults([first, second, other], Date.parse(second.createdAt))).toBeNull();
});
