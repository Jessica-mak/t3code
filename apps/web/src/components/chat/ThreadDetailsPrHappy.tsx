import { selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestDetail, PullRequestRef } from "@t3tools/contracts/pullRequest";
import type { PullRequestDeployment } from "@t3tools/contracts/pullRequestDeployment";
import { plural, useGT } from "gt-react";
import { ArrowUpRightIcon, GitBranchIcon, RocketIcon, ScanSearchIcon } from "lucide-react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";

import { LIVE_REFRESH_MIN_INTERVAL_MS, useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { serverEnvironment } from "~/state/server";
import {
  useEnvironmentQuery,
  useEnvironmentQueryRefresh,
  useEnvironmentQuerySelector,
} from "~/state/query";

import { pullRequestPanelReference } from "../pullRequest/usePullRequestDetail";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS } from "./threadDetailsPanelStyles";
import {
  type ChecksSummary,
  type ConductorReview,
  type FindingPriority,
  type QaLedgerStatus,
  type QaLevel,
  formatRunClock,
  isSameCommit,
  resolveQaChecklistCounts,
  summarizeChecks,
  summarizeConductorReview,
  summarizePrHealthMood,
  summarizeQaLedger,
} from "./prHappy.logic";
import { PrHealthCharacters } from "./PrHealthCharacters";

const ACTIVITY_REFRESH_MS = 2 * 60_000;
const LOCAL_CI_REFRESH_MS = LIVE_REFRESH_MIN_INTERVAL_MS;
const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const TONE = {
  success: "text-success-foreground",
  failure: "text-destructive",
  pending: "text-warning-foreground",
  muted: "text-muted-foreground/60",
} as const;
type Tone = keyof typeof TONE;

/** Arcs drawn clockwise from the top, each a share of the full circle. */
function Ring({
  arcs,
}: {
  arcs: ReadonlyArray<{ readonly share: number; readonly className: string }>;
}) {
  const starts = arcs.map((_, index) =>
    arcs.slice(0, index).reduce((sum, arc) => sum + arc.share * RING_CIRCUMFERENCE, 0),
  );
  return (
    <svg viewBox="0 0 18 18" aria-hidden className="size-4.5 shrink-0 -rotate-90">
      <circle
        cx="9"
        cy="9"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.25"
        className="stroke-current text-muted-foreground/20"
      />
      {arcs.map((arc, index) => {
        if (arc.share <= 0) return null;
        const length = arc.share * RING_CIRCUMFERENCE;
        return (
          <circle
            // oxlint-disable-next-line react/no-array-index-key -- arcs are positional and never reorder
            key={index}
            cx="9"
            cy="9"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="2.25"
            strokeDasharray={`${length} ${RING_CIRCUMFERENCE - length}`}
            strokeDashoffset={-(starts[index] ?? 0)}
            className={cn("stroke-current", arc.className)}
          />
        );
      })}
    </svg>
  );
}

type OpenLink = (event: ReactMouseEvent<HTMLElement>, url: string) => void;

/** What one PR happy item shows at rest, and the details its hover card adds. */
interface Stat {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
  readonly valueTone: Tone | null;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly url: string | null;
}

/** Counts up from `since` (ms on the environment's clock), re-rendering only itself each second. */
function RunClock({ since, until = null }: { since: number; until?: number | null }) {
  const now = useNowSecond();
  return <span className="tabular-nums">{formatRunClock(((until ?? now) - since) / 1000)}</span>;
}

/** Hover or click shows the item's details; the card links out when there is somewhere to go. */
function StatCard({
  stat,
  onOpen,
  children,
}: {
  stat: Stat;
  onOpen: OpenLink;
  children: ReactNode;
}) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={200}
        closeDelay={100}
        render={<button type="button" />}
        className={cn(
          "min-w-0 rounded-lg text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50",
          "hover:bg-black/[0.035] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
          "flex items-center py-1.5",
          THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
        )}
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup side="left" align="start" sideOffset={8} padding="compact" width="sm">
        <div className="flex flex-col gap-1 text-xs">
          <div className="font-medium text-foreground">{stat.title}</div>
          <div className="text-muted-foreground">{stat.detail}</div>
          {stat.url === null ? null : (
            <button
              type="button"
              className="mt-1 inline-flex w-fit items-center gap-1 rounded-md text-foreground/80 underline-offset-2 hover:text-foreground hover:underline"
              onClick={(event) => onOpen(event, stat.url as string)}
              onAuxClick={(event) => onOpen(event, stat.url as string)}
            >
              {gt`Open on GitHub`}
              <ArrowUpRightIcon aria-hidden className="size-3" />
            </button>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** A compact tile in the status strip: icon, a small label, and its value. */
function StatTile({ stat, onOpen }: { stat: Stat; onOpen: OpenLink }) {
  return (
    <StatCard stat={stat} onOpen={onOpen}>
      <span className="inline-flex size-4 shrink-0 items-center justify-center">{stat.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-2xs text-muted-foreground">{stat.label}</span>
        <span
          className={cn(
            "block truncate text-xs font-medium",
            stat.valueTone === null ? "text-foreground/80" : TONE[stat.valueTone],
          )}
        >
          {stat.value}
        </span>
      </span>
    </StatCard>
  );
}

function checksStat(gt: ReturnType<typeof useGT>, checks: ChecksSummary, url: string): Stat {
  const { counts, total } = checks;
  const share = (count: number) => (total === 0 ? 0 : count / total);
  const parts = [
    counts.failing > 0 ? gt`${{ count: counts.failing }} failing` : null,
    counts.pending > 0 ? gt`${{ count: counts.pending }} in progress` : null,
    counts.actionRequired > 0 ? gt`${{ count: counts.actionRequired }} awaiting action` : null,
    counts.skipped > 0 ? gt`${{ count: counts.skipped }} skipped` : null,
    counts.neutral > 0 ? gt`${{ count: counts.neutral }} neutral` : null,
    counts.successful > 0 ? gt`${{ count: counts.successful }} successful` : null,
  ].filter((part) => part !== null);
  const title = {
    conflicting: gt`Checks awaiting conflict resolution`,
    failing: gt`Some checks were not successful`,
    pending: gt`Some checks haven't completed yet`,
    passing: gt`All checks have passed`,
    none: gt`No checks reported`,
  }[checks.state];
  const value = {
    conflicting: gt`Conflict`,
    failing: gt`${{ count: counts.failing }} failed`,
    pending: gt`${{ count: counts.pending + counts.actionRequired }} running`,
    passing: gt`Passed`,
    none: "-",
  }[checks.state];
  const valueTone: Tone = {
    conflicting: "failure",
    failing: "failure",
    pending: "pending",
    passing: "success",
    none: "muted",
  }[checks.state] as Tone;
  return {
    icon: (
      <Ring
        arcs={[
          { share: share(counts.successful), className: TONE.success },
          { share: share(counts.failing), className: TONE.failure },
          { share: share(counts.pending + counts.actionRequired), className: TONE.pending },
          { share: share(counts.skipped + counts.neutral), className: TONE.muted },
        ]}
      />
    ),
    label: gt`CI/CD`,
    value,
    valueTone,
    title,
    detail:
      parts.length === 0
        ? gt`CI/CD`
        : gt`${{ list: parts.join(", ") }} ${plural({ count: total }, { one: "check", other: "checks" })}`,
    url,
  };
}

function localCiStat(gt: ReturnType<typeof useGT>, startedAt: number): Stat {
  return {
    icon: (
      <span className={cn("inline-flex shrink-0", TONE.pending)}>
        <Spinner size="md" />
      </span>
    ),
    label: gt`CI/CD`,
    value: <RunClock since={startedAt} />,
    valueTone: "pending",
    title: gt`Local CI/CD running`,
    detail: <RunClock since={startedAt} />,
    url: null,
  };
}

function deploymentStat(
  gt: ReturnType<typeof useGT>,
  deployment: PullRequestDeployment,
  headSha: string | undefined,
): Stat {
  const { environment, state } = deployment;
  const created = Date.parse(deployment.createdAt);
  const finished = deployment.finishedAt === null ? null : Date.parse(deployment.finishedAt);
  const clock = Number.isNaN(created) ? (
    "-"
  ) : (
    <RunClock
      since={created}
      until={finished !== null && !Number.isNaN(finished) ? finished : null}
    />
  );
  const tone: Tone =
    state === "running"
      ? "pending"
      : state === "success"
        ? "success"
        : state === "failure"
          ? "failure"
          : "muted";
  const notes = [
    state === "inactive" ? gt`replaced by a newer deployment` : null,
    isSameCommit(deployment.sha, headSha) === false ? gt`older commit` : null,
  ].filter((note) => note !== null);
  return {
    icon:
      state === "running" ? (
        <span className={cn("inline-flex shrink-0", TONE.pending)}>
          <Spinner size="md" />
        </span>
      ) : (
        <RocketIcon aria-hidden className={cn("size-4 shrink-0", TONE[tone])} />
      ),
    label: gt`Deploy`,
    value: clock,
    valueTone: tone,
    title: {
      running: gt`Deploying to ${{ environment }}`,
      success: gt`Deployed to ${{ environment }}`,
      failure: gt`Deployment to ${{ environment }} failed`,
      inactive: gt`Deployed to ${{ environment }}`,
    }[state],
    detail: (
      <>
        {state === "running" ? gt`Running for` : gt`Took`} {clock}
        {notes.length > 0 ? ` · ${notes.join(" · ")}` : null}
      </>
    ),
    url: deployment.url,
  };
}

/** How far the head is behind its base, from the comparison the PR read already carries. */
function baseStat(
  gt: ReturnType<typeof useGT>,
  detail: Pick<PullRequestDetail, "url" | "baseBranch" | "baseComparison" | "behindBy">,
): Stat | null {
  const { baseBranch } = detail;
  if (detail.baseComparison === "up-to-date") {
    return {
      icon: <GitBranchIcon aria-hidden className={cn("size-4 shrink-0", TONE.success)} />,
      label: gt({ context: "pull request base branch" })`Base`,
      value: gt`Up to date`,
      valueTone: "success",
      title: gt`Up to date with ${{ baseBranch }}`,
      detail: gt`Has every commit on ${{ baseBranch }}`,
      url: detail.url,
    };
  }
  if (detail.baseComparison !== "behind") return null;
  const count = detail.behindBy;
  return {
    icon: <GitBranchIcon aria-hidden className={cn("size-4 shrink-0", TONE.pending)} />,
    label: gt({ context: "pull request base branch" })`Base`,
    value: count === undefined ? gt`Behind` : gt`${{ count }} behind`,
    valueTone: "pending",
    title:
      count === undefined
        ? gt`Behind ${{ baseBranch }}`
        : gt`${{ count }} ${plural({ count }, { one: "commit", other: "commits" })} behind ${{ baseBranch }}`,
    detail: gt`Update the branch to catch up`,
    url: detail.url,
  };
}

// The QA report's status colours, in its worst-to-best order.
const QA_STATUS_TONE = {
  not_run: "text-qa-not-run",
  waiting: "text-qa-waiting",
  blocked: "text-qa-blocked",
  fail: "text-qa-fail",
  partial: "text-qa-partial",
  pass: "text-qa-pass",
  out_of_scope: "text-qa-out-of-scope",
} as const satisfies Record<QaLedgerStatus, string>;
const QA_RING_ORDER = [
  "pass",
  "partial",
  "fail",
  "blocked",
  "waiting",
  "not_run",
  "out_of_scope",
] as const;

function qaStat(
  gt: ReturnType<typeof useGT>,
  qa: (QaLevel & NonNullable<ReturnType<typeof resolveQaChecklistCounts>>) | null,
  loading: boolean,
): Stat {
  if (qa === null) {
    return {
      icon: loading ? <Spinner size="md" tone="muted" /> : <Ring arcs={[]} />,
      label: gt`QA`,
      value: "-",
      valueTone: "muted",
      title: gt`QA`,
      detail: loading ? gt`Loading...` : gt`No QA results yet`,
      url: null,
    };
  }
  const { counts, previousRun } = qa;
  const labels: Record<QaLedgerStatus, string> = {
    pass: gt`${{ count: counts.pass }} passed`,
    partial: gt`${{ count: counts.partial }} partial`,
    fail: gt`${{ count: counts.fail }} failed`,
    blocked: gt`${{ count: counts.blocked }} blocked`,
    waiting: gt`${{ count: counts.waiting }} running`,
    not_run: gt`${{ count: counts.not_run }} not run`,
    out_of_scope: gt`${{ count: counts.out_of_scope }} out of scope`,
  };
  const shown = QA_RING_ORDER.filter((status) => counts[status] > 0);
  const levelTone =
    qa.state === "passing"
      ? QA_STATUS_TONE.pass
      : qa.state === "failing"
        ? QA_STATUS_TONE.fail
        : qa.state === "running"
          ? QA_STATUS_TONE.waiting
          : QA_STATUS_TONE.partial;
  const level =
    qa.state === "passing"
      ? gt({ context: "QA level: every check passed" })`passing`
      : qa.state === "failing"
        ? gt({ context: "QA level: some checks failed" })`failing`
        : qa.state === "running"
          ? gt({ context: "QA level: checks are being tested now" })`running`
          : gt({ context: "QA level: some checks not run yet" })`incomplete`;
  return {
    icon: (
      <Ring
        arcs={QA_RING_ORDER.map((status) => ({
          share: qa.total === 0 ? 0 : counts[status] / qa.total,
          className: QA_STATUS_TONE[status],
        }))}
      />
    ),
    label: gt`QA`,
    value: (
      <span className={cn("tabular-nums", levelTone)}>
        {qa.passed}/{qa.total}
      </span>
    ),
    valueTone: null,
    title: (
      <>
        {gt`QA`}{" "}
        <span className={cn("tabular-nums", levelTone)}>
          {qa.passed}/{qa.total}
        </span>{" "}
        {level}
      </>
    ),
    detail: (
      <>
        {shown.map((status, index) => (
          <span key={status}>
            {index > 0 ? " · " : null}
            <span className={cn("tabular-nums", QA_STATUS_TONE[status])}>{labels[status]}</span>
          </span>
        ))}
        {previousRun ? (
          <>
            {shown.length > 0 ? " · " : null}
            {gt`older run`}
          </>
        ) : null}
      </>
    ),
    url: qa.url,
  };
}

const PRIORITY_TONE: Record<FindingPriority, Tone> = {
  P0: "failure",
  P1: "failure",
  P2: "pending",
  P3: "muted",
};

function reviewStat(
  gt: ReturnType<typeof useGT>,
  review: ConductorReview | null,
  loading: boolean,
): Stat {
  const priorities = (["P0", "P1", "P2", "P3"] as const).filter(
    (priority) => (review?.findings[priority] ?? 0) > 0,
  );
  const tone: Tone =
    review === null || !review.hasResult
      ? "muted"
      : review.findings.P0 + review.findings.P1 > 0
        ? "failure"
        : review.total > 0
          ? "pending"
          : "success";
  const findings =
    review === null || !review.hasResult
      ? null
      : priorities.length === 0
        ? gt`No findings`
        : priorities.map((priority) => (
            <span key={priority} className={cn("tabular-nums", TONE[PRIORITY_TONE[priority]])}>
              {review.findings[priority]} {priority}{" "}
            </span>
          ));
  const notes = [
    review?.reviewing ? gt`Reviewing...` : null,
    review?.current === false ? gt`older commit` : null,
  ].filter((note) => note !== null);
  return {
    icon:
      loading || review?.reviewing ? (
        <Spinner size="md" tone="muted" />
      ) : (
        <ScanSearchIcon aria-hidden className={cn("size-4 shrink-0", TONE[tone])} />
      ),
    label: gt`Review`,
    value: loading ? "-" : findings === null ? "-" : priorities.length === 0 ? gt`Clean` : findings,
    valueTone: priorities.length === 0 ? tone : null,
    title: gt`Conductor review`,
    detail: loading ? (
      gt`Loading...`
    ) : findings === null && notes.length === 0 ? (
      gt`Not reviewed yet`
    ) : (
      <>
        {findings}
        {findings !== null && notes.length > 0 ? " · " : null}
        {notes.join(" · ")}
      </>
    ),
    url: review?.url ?? null,
  };
}

/** PR happy: CI/CD checks, the QA level, Conductor's findings and base freshness for the current pull request. */
export function ThreadDetailsPrHappy({
  environmentId,
  reference,
  detail,
  onOpen,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  detail: Pick<
    PullRequestDetail,
    | "url"
    | "headSha"
    | "headBranch"
    | "baseBranch"
    | "baseComparison"
    | "behindBy"
    | "isDraft"
    | "checks"
    | "mergeability"
    | "state"
  >;
  onOpen: (event: ReactMouseEvent<HTMLElement>, url: string) => void;
}) {
  const gt = useGT();
  const charactersEnabled = useClientSettings((settings) => settings.prHealthCharactersEnabled);
  // The panel's key order, so the pull request panel and this share one activity read.
  const activityAtom = pullRequestEnvironment.activity({
    environmentId,
    input: pullRequestPanelReference(reference),
  });
  const activity = useEnvironmentQuerySelector(activityAtom, selectEnvironmentQueryData);
  const activityQuery = useEnvironmentQueryRefresh(activityAtom);
  // A draft is checked locally with cd:local before GitHub's CI runs on it.
  const localCiQuery = useEnvironmentQuery(
    detail.isDraft
      ? serverEnvironment.localCiRun({
          environmentId,
          input: {
            headBranch: detail.headBranch,
            ...(detail.headSha === undefined ? {} : { headSha: detail.headSha }),
          },
        })
      : null,
  );
  useLiveRefresh(
    () => {
      if (!localCiQuery.isPending) localCiQuery.refresh();
    },
    {
      enabled: detail.isDraft && detail.state === "open",
      key: `pr-happy-local-ci:${environmentId}:${reference.repository}#${reference.number}`,
      intervalMs: LOCAL_CI_REFRESH_MS,
    },
  );
  const deploymentQuery = useEnvironmentQuery(
    serverEnvironment.pullRequestDeployment({
      environmentId,
      input: {
        repository: reference.repository,
        headBranch: detail.headBranch,
        number: reference.number,
      },
    }),
  );
  useLiveRefresh(
    () => {
      if (!deploymentQuery.isPending) deploymentQuery.refresh();
    },
    {
      enabled: deploymentQuery.data?.state === "running",
      key: `pr-happy-deployment:${environmentId}:${reference.repository}#${reference.number}`,
      intervalMs: LOCAL_CI_REFRESH_MS,
    },
  );
  useLiveRefresh(
    () => {
      if (!activityQuery.isPending()) activityQuery.refresh();
      if (!deploymentQuery.isPending) deploymentQuery.refresh();
    },
    {
      enabled: detail.state === "open",
      key: `pr-happy:${environmentId}:${reference.host}:${reference.repository}#${reference.number}`,
      intervalMs: ACTIVITY_REFRESH_MS,
    },
  );
  const comments = activity?.comments ?? [];
  const loading = activity === null;
  const checks = summarizeChecks(detail.checks, detail.mergeability === "conflicting");
  const resolvedQa = resolveQaChecklistCounts(comments);
  const qa = resolvedQa && { ...resolvedQa, ...summarizeQaLedger(resolvedQa.counts) };
  const review = summarizeConductorReview(comments, detail.headSha);
  const deployment = deploymentQuery.data;
  const mood = summarizePrHealthMood({
    state: detail.state,
    checks: checks.state,
    localCiRunning: Boolean(localCiQuery.data),
    qa: qa?.state ?? null,
    review,
    deployment: deployment?.state ?? null,
  });
  const base = detail.state === "open" ? baseStat(gt, detail) : null;
  const stats = [
    localCiQuery.data
      ? localCiStat(gt, localCiQuery.data.startedAt)
      : checksStat(gt, checks, `${detail.url}/checks`),
    qaStat(gt, qa, loading),
    reviewStat(gt, review, loading),
    ...(base ? [base] : []),
    ...(deployment ? [deploymentStat(gt, deployment, detail.headSha)] : []),
  ];
  return (
    <div data-thread-details-pr-happy className="flex flex-col pb-1">
      <div className="px-2.5 pt-1.5 pb-0.5 text-2xs font-medium text-muted-foreground select-none">
        {gt`PR Health`}
      </div>
      <div className={cn("grid gap-0.5", stats.length > 3 ? "grid-cols-2" : "grid-cols-3")}>
        {stats.map((stat, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the tiles are positional and never reorder
          <StatTile key={index} stat={stat} onOpen={onOpen} />
        ))}
      </div>
      {charactersEnabled && (
        <div className="flex justify-center">
          <PrHealthCharacters key={`${environmentId}:${detail.url}`} mood={mood} />
        </div>
      )}
    </div>
  );
}
