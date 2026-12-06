import { describe, expect, it } from "vite-plus/test";

import {
  formatRunClock,
  latestConductorQaChecklist,
  resolveQaChecklistCounts,
  summarizeChecks,
  summarizeConductorReview,
  summarizePrHealthMood,
  summarizeQaLedger,
  type QaLedgerStatus,
} from "./prHappy.logic";

const HEAD = "7f0f51acc071e32dbc8dae96410184b93036b8f2";
let minute = 0;
const comment = (login: string, body: string) => ({
  author: { login },
  kind: "issue-comment" as const,
  body,
  createdAt: `2026-11-18T12:${String(minute++).padStart(2, "0")}:00Z`,
  url: `https://github.com/o/r/pull/1#issuecomment-${minute}`,
});
const bot = (body: string) => comment("nv-amd", body);
const started = (sha: string) =>
  bot(`Conductor started reviewing https://github.com/o/r/pull/1 at ${sha}: conductor://x`);

describe("summarizeChecks", () => {
  it("counts checks by status the way GitHub's merge box does", () => {
    const checks = [
      ...Array.from({ length: 11 }, () => ({ status: "skipped" as const })),
      { status: "success" as const },
      { status: "success" as const },
    ];
    expect(summarizeChecks(checks, false)).toMatchObject({
      state: "passing",
      counts: { skipped: 11, successful: 2, failing: 0 },
      total: 13,
    });
    expect(summarizeChecks(checks, true).state).toBe("conflicting");
    expect(summarizeChecks([{ status: "cancelled" }, { status: "pending" }], false).state).toBe(
      "failing",
    );
    expect(summarizeChecks([{ status: "action-required" }], false).state).toBe("pending");
    expect(summarizeChecks([], false).state).toBe("none");
  });
});

describe("summarizeConductorReview", () => {
  it("counts only this round's findings, not the rechecked earlier ones", () => {
    const review = summarizeConductorReview(
      [
        comment("me", "/nv review"),
        started("7f0f51acc071"),
        bot(
          [
            "## Findings found",
            "",
            "### [P1] Not verified on the PR environment",
            "### [P2] Bind replacement authority to the request being corrected",
            "### 3. [P2] Numbered findings count too",
            "## Prior findings rechecked",
            "### [P1] An earlier finding, now resolved",
            "## Checks and coverage",
          ].join("\n"),
        ),
      ],
      HEAD,
    );
    expect(review).toMatchObject({
      findings: { P0: 0, P1: 1, P2: 2, P3: 0 },
      total: 3,
      reviewedSha: "7f0f51acc071",
      current: true,
      reviewing: false,
    });
  });

  it("reads a clean review and marks one on an older commit", () => {
    const review = summarizeConductorReview(
      [started("0337ba513681"), bot("## No findings found\n\n## Prior findings rechecked")],
      HEAD,
    );
    expect(review).toMatchObject({ total: 0, current: false, reviewing: false });
  });

  it("shows a started or queued review until it ends", () => {
    const earlier = [started("0337ba513681"), bot("## Findings found\n\n### [P3] Nit")];
    const running = started(HEAD.slice(0, 12));
    // The link opens the run in progress; the counts stay with the last finished review.
    expect(summarizeConductorReview([...earlier, running], HEAD)).toMatchObject({
      total: 1,
      reviewing: true,
      hasResult: true,
      url: running.url,
    });
    const queued = bot("Conductor review is queued. It will start soon.");
    expect(summarizeConductorReview([queued], HEAD)).toMatchObject({
      total: 0,
      reviewing: true,
      hasResult: false,
      url: queued.url,
    });
    expect(
      summarizeConductorReview(
        [...earlier, started(HEAD.slice(0, 12)), bot("Conductor paused after repeated failures.")],
        HEAD,
      )?.reviewing,
    ).toBe(false);
  });

  it("ignores other people's comments and bot messages that are not results", () => {
    expect(
      summarizeConductorReview(
        [
          comment("someone", "## Findings found\n\n### [P0] Not from the bot"),
          bot("The review on these exact commits is not clean yet, so QA cannot start."),
        ],
        HEAD,
      ),
    ).toBeNull();
  });
});

describe("summarizeQaLedger", () => {
  const counts = (fields: Partial<Record<QaLedgerStatus, number>>) => ({
    not_run: 0,
    waiting: 0,
    blocked: 0,
    fail: 0,
    partial: 0,
    pass: 0,
    out_of_scope: 0,
    ...fields,
  });

  it("includes out-of-scope checks in the total and bases passing on in-scope checks", () => {
    expect(summarizeQaLedger(counts({ pass: 49, out_of_scope: 7 }))).toEqual({
      passed: 49,
      total: 56,
      state: "passing",
    });
  });

  it("fails on any failure, shows a run in progress, and is otherwise incomplete", () => {
    expect(summarizeQaLedger(counts({ pass: 32, fail: 11, partial: 1 }))).toMatchObject({
      total: 44,
      state: "failing",
    });
    expect(summarizeQaLedger(counts({ pass: 6, waiting: 2, blocked: 2 })).state).toBe("running");
    expect(summarizeQaLedger(counts({ pass: 6, blocked: 4 })).state).toBe("incomplete");
    expect(summarizeQaLedger(counts({ out_of_scope: 3 })).state).toBe("empty");
  });
});

describe("Conductor QA checklist", () => {
  const checklistComment = (size: number, part: number) =>
    `## QA: ${size} things to test\n\n<!-- conductor-qa:run:revision:${part}/3 -->`;

  it("uses the edited first part and ignores continuation parts and lookalikes", () => {
    const first = bot(checklistComment(66, 1));
    const newest = { ...first, editedAt: "2026-11-24T12:18:59Z" };
    expect(
      latestConductorQaChecklist([
        newest,
        bot(checklistComment(52, 1)),
        bot(checklistComment(99, 2)),
        comment("someone-else", checklistComment(100, 1)),
      ]),
    ).toEqual({ total: 66, editedAt: newest.editedAt, url: first.url });
  });
});

describe("resolveQaChecklistCounts", () => {
  const checklist = {
    ...bot("## QA: 45 things to test\n\n<!-- conductor-qa:run:revision:1/2 -->"),
    createdAt: "2026-11-30T21:13:23Z",
    editedAt: "2026-12-03T14:18:18Z",
  };
  const round2 = {
    ...comment(
      "Jessica-mak",
      [
        "## QA Round 2 results — checks 1–45",
        "",
        "**Overall (all 45):** 10 pass · 1 fail · 23 partial · 8 blocked · 0 skipped · 3 accepted (not a pass) · 0 with tester · 0 open",
      ].join("\n"),
    ),
    createdAt: "2026-12-03T18:24:14Z",
  };
  const round10 = {
    ...comment(
      "Jessica-mak",
      "## QA Round 10 — `e26cbf6aec`\n\n**2 passed, 1 partial.** Tests ran serially on the settled preview with at least 15 seconds between turns.",
    ),
    createdAt: "2026-12-04T04:58:45Z",
  };
  const round11 = {
    ...comment(
      "Jessica-mak",
      [
        "## QA Round 11 checkpoint",
        "",
        "**Checkpoint results** — 1 pass, 8 partial, 7 blocked. Eight other open checks carry forward. The latest results across all 45 checks are **19 pass, 16 partial, 7 blocked, 3 accepted, 0 fail**.",
      ].join("\n"),
    ),
    createdAt: "2026-12-04T11:11:00Z",
  };

  it("uses the latest complete totals and link from #952", () => {
    const qa = resolveQaChecklistCounts([checklist, round11, round2, round10])!;
    expect(qa).toEqual({
      counts: {
        pass: 19,
        fail: 0,
        partial: 16,
        blocked: 7,
        out_of_scope: 3,
        waiting: 0,
        not_run: 0,
      },
      previousRun: false,
      url: round11.url,
    });
    expect(summarizeQaLedger(qa.counts)).toEqual({ passed: 19, total: 45, state: "incomplete" });
  });

  it("reads Round 2's overall line and skips targeted retests", () => {
    const qa = resolveQaChecklistCounts([checklist, round2, round10])!;
    expect(qa).toEqual({
      counts: {
        pass: 10,
        fail: 1,
        partial: 23,
        blocked: 8,
        out_of_scope: 3,
        waiting: 0,
        not_run: 0,
      },
      previousRun: false,
      url: round2.url,
    });
    expect(summarizeQaLedger(qa.counts).state).toBe("failing");
  });

  it("keeps an older run's totals after a checklist regeneration, as on #952", () => {
    const regenerated = {
      ...bot("## QA: 52 things to test\n\n<!-- conductor-qa:run:revision:1/2 -->"),
      createdAt: "2026-11-30T21:13:23Z",
      editedAt: "2026-12-05T19:36:39Z",
    };
    const round14 = {
      ...comment(
        "Jessica-mak",
        "## QA round 14\n\nAcross all 52 checks, **36 pass, 8 partial, 6 blocked and 2 accepted for after release**. #28 remains partial overall.",
      ),
      createdAt: "2026-12-05T15:03:22Z",
    };
    const round16 = {
      ...comment("Jessica-mak", "## QA round 16 · #37\n\n**#37 passes** on the settled preview."),
      createdAt: "2026-12-05T19:43:16Z",
    };
    const qa = resolveQaChecklistCounts([regenerated, round14, round16])!;
    expect(qa).toEqual({
      counts: {
        pass: 36,
        fail: 0,
        partial: 8,
        blocked: 6,
        out_of_scope: 2,
        waiting: 0,
        not_run: 0,
      },
      previousRun: true,
      url: round14.url,
    });
    expect(summarizeQaLedger(qa.counts)).toEqual({ passed: 36, total: 52, state: "incomplete" });
  });

  it("counts checks a regeneration added as not run", () => {
    const grown = {
      ...bot("## QA: 50 things to test\n\n<!-- conductor-qa:run:revision:1/2 -->"),
      createdAt: "2026-11-30T21:13:23Z",
      editedAt: "2026-12-04T12:00:00Z",
    };
    expect(resolveQaChecklistCounts([grown, round11])).toMatchObject({
      counts: { pass: 19, not_run: 5 },
      previousRun: true,
      url: round11.url,
    });
  });

  it("uses the checklist alone, the summary alone, or no QA result", () => {
    expect(resolveQaChecklistCounts([checklist, round10])).toMatchObject({
      counts: { pass: 0, not_run: 45 },
      previousRun: false,
      url: checklist.url,
    });
    const qa = resolveQaChecklistCounts([round11])!;
    expect(summarizeQaLedger(qa.counts).total).toBe(45);
    expect(qa.url).toBe(round11.url);
    expect(resolveQaChecklistCounts([round10])).toBeNull();
  });

  it("combines aliases and fills unreported checks with not run", () => {
    const summary = {
      ...round11,
      author: { login: "another-author" },
      body: "## qa RESULTS\n\nOverall (all 40): 20 pass, 2 with tester, 1 running, 1 open, 2 not run, 3 skipped, 4 accepted",
    };
    const qa = resolveQaChecklistCounts([checklist, summary])!;
    expect(qa.counts).toMatchObject({ pass: 20, waiting: 3, not_run: 15, out_of_scope: 7 });
    expect(summarizeQaLedger(qa.counts)).toEqual({ passed: 20, total: 45, state: "running" });
  });

  it("reads the Totals and Consolidated checklist lines from later #952 rounds", () => {
    const regenerated = {
      ...bot("## QA: 52 things to test\n\n<!-- conductor-qa:run:revision:1/3 -->"),
      createdAt: "2026-11-30T21:13:23Z",
      editedAt: "2026-12-07T11:26:16Z",
    };
    const round20 = {
      ...comment(
        "Jessica-mak",
        "### QA round 20 on `1adf044`\n\n**Totals** · 41 passed, 2 partial (#43 and #50), 6 skipped, 2 accepted, 1 pending checklist update, 0 failed and 0 blocked.",
      ),
      createdAt: "2026-12-06T13:26:35Z",
    };
    expect(resolveQaChecklistCounts([round20])!.counts).toEqual({
      pass: 41,
      fail: 0,
      partial: 2,
      blocked: 0,
      out_of_scope: 8,
      waiting: 1,
      not_run: 0,
    });

    const round22 = {
      ...comment(
        "Jessica-mak",
        "## QA round 22 — #30 PASS\n\n- **Saved quote.** Quoted 2 lines.\n\n**Consolidated checklist** · 41 passed · 5 accepted · 6 skipped.",
      ),
      createdAt: "2026-12-07T13:49:23Z",
    };
    const qa = resolveQaChecklistCounts([regenerated, round20, round22])!;
    expect(qa).toMatchObject({
      counts: { pass: 41, out_of_scope: 11, not_run: 0 },
      previousRun: false,
      url: round22.url,
    });
    expect(summarizeQaLedger(qa.counts)).toMatchObject({ passed: 41, total: 52 });
  });

  it("ignores review text and malformed newer summaries", () => {
    const review = { ...round11, kind: "review" as const };
    const malformed = { ...round11, body: "## QA Round 11\n\nOverall (all 45): 50 pass" };
    expect(resolveQaChecklistCounts([round2, review, malformed])?.url).toBe(round2.url);
  });
});

describe("formatRunClock", () => {
  it("counts minutes and seconds, adding hours past the first", () => {
    expect(formatRunClock(0)).toBe("0:00");
    expect(formatRunClock(247.9)).toBe("4:07");
    expect(formatRunClock(3723)).toBe("1:02:03");
  });
});

describe("summarizePrHealthMood", () => {
  const clear = {
    state: "open",
    checks: "passing",
    localCiRunning: false,
    qa: null,
    review: null,
    deployment: null,
  } satisfies Parameters<typeof summarizePrHealthMood>[0];
  const finding = (priority: number) =>
    summarizeConductorReview([bot(`## Findings found\n\n### [P${priority}] An issue`)], HEAD);
  const reviewing = summarizeConductorReview([started(HEAD)], HEAD);

  it.each([
    [
      "merged takes precedence over failures and running work",
      { state: "merged", checks: "failing", deployment: "failure", review: reviewing },
      "merged",
    ],
    [
      "failed checks take precedence over an active review",
      { checks: "failing", review: reviewing },
      "trouble",
    ],
    ["merge conflict", { checks: "conflicting" }, "trouble"],
    [
      "failed QA takes precedence over pending checks",
      { checks: "pending", qa: "failing" },
      "trouble",
    ],
    ["P0 finding", { review: finding(0) }, "trouble"],
    [
      "P1 finding takes precedence over local CI",
      { review: finding(1), localCiRunning: true },
      "trouble",
    ],
    ["failed deployment", { deployment: "failure" }, "trouble"],
    ["pending checks", { checks: "pending" }, "progress"],
    ["active local CI", { localCiRunning: true }, "progress"],
    ["running QA", { qa: "running" }, "progress"],
    ["active review", { review: reviewing }, "progress"],
    ["running deployment", { deployment: "running" }, "progress"],
    ["passing checks with no other results", {}, "passed"],
    [
      "passing QA and deployment with minor findings",
      { qa: "passing", deployment: "success", review: finding(2) },
      "passed",
    ],
    ["no in-scope QA checks", { qa: "empty" }, "passed"],
    ["unfinished QA keeps passing checks in progress", { qa: "incomplete" }, "progress"],
    ["inactive deployment", { deployment: "inactive" }, "idle"],
    ["no checks", { checks: "none" }, "idle"],
  ] satisfies ReadonlyArray<
    [string, Partial<Parameters<typeof summarizePrHealthMood>[0]>, string]
  >)("%s", (_name, input, expected) => {
    expect(summarizePrHealthMood({ ...clear, ...input })).toBe(expected);
  });
});
