import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  PullRequestCheck,
  PullRequestComment,
  PullRequestDeployment,
  PullRequestState,
} from "@t3tools/contracts";

/** The GitHub account the Conductor review bot posts as. */
const CONDUCTOR_BOT_LOGIN = "nv-amd";

interface Comment {
  readonly author: { readonly login: string } | null;
  readonly body: string;
  readonly url: string | null;
}

const firstLine = (body: string) => body.trimStart().split("\n", 1)[0]?.trim() ?? "";
const isConductor = (comment: Comment) =>
  comment.author?.login.toLowerCase() === CONDUCTOR_BOT_LOGIN;
const sameCommit = (sha: string, headSha: string | undefined) =>
  headSha !== undefined && sha.length >= 7 && headSha.toLowerCase().startsWith(sha.toLowerCase());

const NEXT_VERSE_REPOSITORY = /^github\.com\/next-verse-ai\/[^/]+$/i;

export function isNextVersePrHappyProject(
  project: Pick<EnvironmentProject, "isScratch" | "repositoryIdentity"> | null,
): boolean {
  if (project === null || project.isScratch) return false;
  const identity = project.repositoryIdentity;
  return [identity?.canonicalKey, identity?.origin?.canonicalKey].some(
    (key) => key !== undefined && NEXT_VERSE_REPOSITORY.test(key),
  );
}

export type CheckCounts = Readonly<
  Record<"failing" | "pending" | "actionRequired" | "skipped" | "neutral" | "successful", number>
>;

export interface ChecksSummary {
  readonly state: "conflicting" | "failing" | "pending" | "passing" | "none";
  readonly counts: CheckCounts;
  readonly total: number;
}

export function summarizeChecks(
  checks: ReadonlyArray<Pick<PullRequestCheck, "status">>,
  conflicting: boolean,
): ChecksSummary {
  const count = (...statuses: ReadonlyArray<PullRequestCheck["status"]>) =>
    checks.filter((check) => statuses.includes(check.status)).length;
  const counts = {
    failing: count("failure", "cancelled"),
    pending: count("pending"),
    actionRequired: count("action-required"),
    skipped: count("skipped"),
    neutral: count("neutral"),
    successful: count("success"),
  };
  const state = conflicting
    ? "conflicting"
    : checks.length === 0
      ? "none"
      : counts.failing > 0
        ? "failing"
        : counts.pending + counts.actionRequired > 0
          ? "pending"
          : "passing";
  return { state, counts, total: checks.length };
}

export type FindingPriority = "P0" | "P1" | "P2" | "P3";

export interface ConductorReview {
  readonly findings: Readonly<Record<FindingPriority, number>>;
  readonly total: number;
  /** The short SHA Conductor said it was reviewing, when it said. */
  readonly reviewedSha: string | null;
  /** Null when the review did not say which commit it covered. */
  readonly current: boolean | null;
  /** A newer review has started and not ended yet. */
  readonly reviewing: boolean;
  /** Whether any review finished; the findings come from the latest one that did. */
  readonly hasResult: boolean;
  /** Conductor's newest review comment: a result, or a run started, queued or ended since. */
  readonly url: string | null;
}

const REVIEW_RESULT = /^##\s+(?:no\s+)?findings\s+found\b/i;
const REVIEW_STARTED = /^Conductor started reviewing\b.*?\bat\s+([0-9a-f]{7,40})\b/i;
const REVIEW_QUEUED = /^Conductor review is queued\b/i;
const REVIEW_ENDED =
  /^(?:Review stopped|Conductor turn timed out|Conductor could not finish|Conductor paused)\b/i;
const FINDING_HEADING = /^#{2,4}\s+(?:\d+\.\s+)?\[(P[0-3])\]/;
// Findings a review rechecked from earlier rounds are listed under their own heading.
const EARLIER_FINDINGS_SECTION = /\b(?:prior|previous|earlier)\b/i;

function countFindings(body: string) {
  const findings: Record<FindingPriority, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
  let inFindings = false;
  for (const line of body.split("\n")) {
    if (/^##\s/.test(line)) {
      inFindings = /finding/i.test(line) && !EARLIER_FINDINGS_SECTION.test(line);
      continue;
    }
    const priority = inFindings ? FINDING_HEADING.exec(line)?.[1] : undefined;
    if (priority !== undefined) findings[priority as FindingPriority] += 1;
  }
  return findings;
}

/** Reads the latest Conductor review result from the PR's comments, oldest first. */
export function summarizeConductorReview(
  comments: ReadonlyArray<Comment>,
  headSha: string | undefined,
): ConductorReview | null {
  const bot = comments.filter(isConductor);
  const resultIndex = bot.findLastIndex((comment) => REVIEW_RESULT.test(firstLine(comment.body)));
  const startedIndex = bot.findLastIndex((comment) => {
    const line = firstLine(comment.body);
    return REVIEW_STARTED.test(line) || REVIEW_QUEUED.test(line);
  });
  const endedIndex = bot.findLastIndex((comment) => REVIEW_ENDED.test(firstLine(comment.body)));
  const reviewing = startedIndex > resultIndex && startedIndex > endedIndex;
  const url = bot[Math.max(resultIndex, startedIndex, endedIndex)]?.url ?? null;
  if (resultIndex === -1) {
    return reviewing
      ? {
          findings: { P0: 0, P1: 0, P2: 0, P3: 0 },
          total: 0,
          reviewedSha: null,
          current: null,
          reviewing,
          hasResult: false,
          url,
        }
      : null;
  }
  const result = bot[resultIndex]!;
  const reviewedSha =
    bot
      .slice(0, resultIndex)
      .findLast((comment) => REVIEW_STARTED.test(firstLine(comment.body)))
      ?.body.trimStart()
      .match(REVIEW_STARTED)?.[1] ?? null;
  const findings = countFindings(result.body);
  return {
    findings,
    total: findings.P0 + findings.P1 + findings.P2 + findings.P3,
    reviewedSha,
    current: reviewedSha === null ? null : sameCommit(reviewedSha, headSha),
    reviewing,
    hasResult: true,
    url,
  };
}

const QA_RESULT_STATUSES = {
  pass: "pass",
  passed: "pass",
  fail: "fail",
  failed: "fail",
  partial: "partial",
  blocked: "blocked",
  "with tester": "waiting",
  running: "waiting",
  pending: "waiting",
  open: "not_run",
  "not run": "not_run",
  accepted: "out_of_scope",
  skipped: "out_of_scope",
} as const;

export type QaLedgerStatus = (typeof QA_RESULT_STATUSES)[keyof typeof QA_RESULT_STATUSES];
type QaCounts = Record<QaLedgerStatus, number>;

export interface QaLevel {
  readonly passed: number;
  readonly total: number;
  readonly state: "passing" | "failing" | "running" | "incomplete" | "empty";
}

export function summarizeQaLedger(counts: Readonly<QaCounts>): QaLevel {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const inScope = total - counts.out_of_scope;
  const state =
    inScope === 0
      ? "empty"
      : counts.fail > 0
        ? "failing"
        : counts.pass === inScope
          ? "passing"
          : counts.waiting > 0
            ? "running"
            : "incomplete";
  return { passed: counts.pass, total, state };
}

export type PrHealthMood = "merged" | "trouble" | "progress" | "passed" | "idle";

export function summarizePrHealthMood({
  state,
  checks,
  localCiRunning,
  qa,
  review,
  deployment,
}: {
  readonly state: PullRequestState;
  readonly checks: ChecksSummary["state"];
  readonly localCiRunning: boolean;
  readonly qa: QaLevel["state"] | null;
  readonly review: ConductorReview | null;
  readonly deployment: PullRequestDeployment["state"] | null;
}): PrHealthMood {
  if (state === "merged") return "merged";
  if (
    checks === "failing" ||
    checks === "conflicting" ||
    qa === "failing" ||
    (review !== null && review.findings.P0 + review.findings.P1 > 0) ||
    deployment === "failure"
  ) {
    return "trouble";
  }
  if (
    checks === "pending" ||
    localCiRunning ||
    qa === "running" ||
    qa === "incomplete" ||
    review?.reviewing ||
    deployment === "running"
  ) {
    return "progress";
  }
  if (
    checks === "passing" &&
    (qa === "passing" || qa === "empty" || qa === null) &&
    (deployment === "success" || deployment === null)
  ) {
    return "passed";
  }
  return "idle";
}

interface ConductorQaChecklist {
  readonly total: number;
  readonly editedAt: string;
  readonly url: string | null;
}

export type QaComment = Comment & Pick<PullRequestComment, "createdAt" | "editedAt" | "kind">;

export function latestConductorQaChecklist(
  comments: ReadonlyArray<QaComment>,
): ConductorQaChecklist | null {
  let latest: ConductorQaChecklist | null = null;
  for (const comment of comments) {
    if (!isConductor(comment)) continue;
    const heading = /^## QA: (\d+) things? to test$/i.exec(firstLine(comment.body));
    if (
      !heading ||
      !/<!-- conductor-qa:[^\s:]+:[^\s:]+(?::1\/[1-9]\d*)? -->\s*$/.test(comment.body)
    )
      continue;
    const total = Number(heading[1]);
    if (!Number.isSafeInteger(total)) continue;
    // Regeneration edits part one in place, so the creation date is unchanged.
    const editedAt = comment.editedAt ?? comment.createdAt;
    if (latest === null || Date.parse(editedAt) > Date.parse(latest.editedAt)) {
      latest = { total, editedAt, url: comment.url };
    }
  }
  return latest;
}

const emptyQaCounts = (notRun = 0): QaCounts => ({
  not_run: notRun,
  waiting: 0,
  blocked: 0,
  fail: 0,
  partial: 0,
  pass: 0,
  out_of_scope: 0,
});

const QA_RESULTS_HEADING = /^#{2,3}\s+QA\s+(?:round|results)\b/i;
// Authors word the all-checks line differently from round to round.
const QA_SUMMARY_LINE =
  /^[ \t]*\*{0,2}(?:Overall(?: \(all (\d+)\))?|Totals?|Consolidated checklist)\*{0,2}[ \t]*[:·—-]?\*{0,2}[ \t]+([^\r\n]+)/im;
const QA_LATEST_SENTENCE = /\blatest results across all (\d+) checks are[ \t]+([^.!?\r\n]+)/i;
const QA_STATUS_COUNT =
  /\b(\d+)\s+(passed|pass|failed|fail|partial|blocked|with tester|running|pending|open|not run|accepted|skipped)\b/gi;

function readQaSummary(body: string) {
  if (!QA_RESULTS_HEADING.test(firstLine(body))) return null;
  const summary = QA_SUMMARY_LINE.exec(body) ?? QA_LATEST_SENTENCE.exec(body);
  if (!summary) return null;
  const total = summary[1] === undefined ? null : Number(summary[1]);
  if (total !== null && !Number.isSafeInteger(total)) return null;
  const counts = emptyQaCounts();
  let counted = 0;
  for (const match of summary[2]!.replaceAll("*", "").matchAll(QA_STATUS_COUNT)) {
    const count = Number(match[1]);
    if (!Number.isSafeInteger(count)) return null;
    const label = match[2]!.toLowerCase() as keyof typeof QA_RESULT_STATUSES;
    counts[QA_RESULT_STATUSES[label]] += count;
    counted += count;
  }
  if (counted === 0 || (total !== null && counted > total)) return null;
  return { counts, total: total ?? counted, counted };
}

export function latestQaResults(comments: ReadonlyArray<QaComment>) {
  let latest: {
    comment: QaComment;
    summary: NonNullable<ReturnType<typeof readQaSummary>>;
  } | null = null;
  for (const comment of comments) {
    if (comment.kind !== "issue-comment") continue;
    if (latest && Date.parse(comment.createdAt) < Date.parse(latest.comment.createdAt)) continue;
    const summary = readQaSummary(comment.body);
    if (summary) latest = { comment, summary };
  }
  return latest;
}

export function resolveQaChecklistCounts(comments: ReadonlyArray<QaComment>): {
  readonly counts: Readonly<QaCounts>;
  readonly previousRun: boolean;
  readonly url: string | null;
} | null {
  const checklist = latestConductorQaChecklist(comments);
  const latest = latestQaResults(comments);
  if (latest === null) {
    return (
      checklist && {
        counts: emptyQaCounts(checklist.total),
        previousRun: false,
        url: checklist.url,
      }
    );
  }

  const { comment, summary } = latest;
  const previousRun =
    checklist !== null && Date.parse(comment.createdAt) < Date.parse(checklist.editedAt);
  if (previousRun) {
    return { counts: emptyQaCounts(checklist.total), previousRun, url: comment.url };
  }
  return {
    counts: {
      ...summary.counts,
      not_run:
        summary.counts.not_run + Math.max(summary.total, checklist?.total ?? 0) - summary.counted,
    },
    previousRun,
    url: comment.url,
  };
}

export function isSameCommit(sha: string | null, headSha: string | undefined): boolean | null {
  return sha === null || headSha === undefined ? null : sameCommit(sha, headSha);
}

/** A running timer: `m:ss`, or `h:mm:ss` past an hour. */
export function formatRunClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds % 60)}`
    : `${minutes}:${pad(seconds % 60)}`;
}
