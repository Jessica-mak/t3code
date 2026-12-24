import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestRef } from "@t3tools/contracts/pullRequest";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const SHOTS = (import.meta.env as Record<string, string | undefined>).VITE_PR_HAPPY_SHOTS;
const HEAD = "7f0f51acc071e32dbc8dae96410184b93036b8f2";

const data = vi.hoisted(() => ({
  qaSummary: null as unknown,
  checklist: null as unknown,
  deployment: null as unknown,
}));

vi.mock(import("~/state/server"), async (importOriginal) => ({
  ...(await importOriginal()),
  serverEnvironment: {
    localCiRun: () => ({ kind: "local-ci" }),
    pullRequestDeployment: () => ({ kind: "deployment" }),
  } as never,
}));
vi.mock(import("~/state/pullRequests"), async (importOriginal) => ({
  ...(await importOriginal()),
  pullRequestEnvironment: { activity: () => ({ kind: "activity" }) } as never,
}));
vi.mock(import("~/state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuerySelector: ((_atom: unknown, select: (result: unknown) => unknown) =>
    select(
      AsyncResult.success({
        comments: [
          {
            author: { login: "nv-amd" },
            body: `Conductor started reviewing this pull request at ${HEAD.slice(0, 7)}.`,
            url: "https://github.com/o/r/pull/1001#c1",
          },
          ...(data.checklist === null ? [] : [data.checklist]),
          ...(data.qaSummary === null ? [] : [data.qaSummary]),
          {
            author: { login: "nv-amd" },
            body: "## Findings found\n\n- [P2] One\n- [P2] Two",
            url: "https://github.com/o/r/pull/1001#c2",
          },
        ],
      }),
    )) as never,
  useEnvironmentQueryRefresh: () => ({ refresh: vi.fn(), isPending: () => false }),
  useEnvironmentQuery: ((atom: { kind: string } | null) => ({
    data: atom?.kind === "deployment" ? data.deployment : null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

import "~/index.css";

import { render } from "../../../test/render";
import { ThreadDetailsPrHappy } from "./ThreadDetailsPrHappy";

const reference = {
  host: "github.com",
  repository: "o/r",
  number: 1001,
  projectId: ProjectId.make("project"),
} as unknown as PullRequestRef;

const detail = {
  url: "https://github.com/o/r/pull/1001",
  headSha: HEAD,
  headBranch: "t3/web-implementation-stack-966",
  baseBranch: "yash/nex-2159-home",
  isDraft: false,
  state: "open" as const,
  mergeability: "mergeable" as const,
  checks: [
    { status: "success" as const },
    ...Array.from({ length: 11 }, () => ({ status: "skipped" as const })),
  ],
};

async function setup(onOpen = vi.fn(), overrides: Record<string, unknown> = {}) {
  const container = document.createElement("div");
  container.style.width = "300px";
  container.style.padding = "8px";
  document.documentElement.classList.add("dark");
  document.body.className = "bg-background text-foreground";
  document.body.append(container);
  const screen = await render(
    <ThreadDetailsPrHappy
      environmentId={EnvironmentId.make("environment")}
      reference={reference}
      detail={{ ...detail, ...overrides } as never}
      onOpen={onOpen}
    />,
    { container, router: false },
  );
  return screen;
}

it("keeps the previous run's results against the regenerated checklist size", async () => {
  using cleanup = new DisposableStack();
  cleanup.defer(() => {
    data.qaSummary = null;
    data.checklist = null;
  });
  const summaryUrl = "https://github.com/o/r/pull/1001#issuecomment-2";
  data.qaSummary = {
    author: { login: "tester" },
    kind: "issue-comment",
    url: summaryUrl,
    createdAt: "2026-11-23T02:00:00.000Z",
    body: "## QA results\n\nOverall (all 62): 52 pass, 10 accepted",
  };
  data.checklist = {
    author: { login: "nv-amd" },
    url: "https://github.com/o/r/pull/1001#issuecomment-1",
    createdAt: "2026-11-10T09:50:38.000Z",
    editedAt: "2026-11-24T12:18:59.000Z",
    body: "## QA: 66 things to test\n\n<!-- conductor-qa:run:revision:1/3 -->",
  };
  const onOpen = vi.fn();
  await using screen = await setup(onOpen);
  expect(screen.container.textContent).toContain("QA52/66");
  await userEvent.hover(screen.getByRole("button", { name: /QA.*52\/66/ }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("older run");
  await userEvent.click(dialog.getByRole("button", { name: "Open on GitHub" }));
  expect(onOpen).toHaveBeenCalledWith(expect.anything(), summaryUrl);
  await expect
    .element(screen.getByRole("button", { name: "PR Health characters" }))
    .toHaveAttribute("data-pr-health-characters", "progress");
});

it("leaves out the Base tile when the host reports no base comparison", async () => {
  await using screen = await setup();
  const text = screen.container.textContent ?? "";
  expect(text).not.toContain(detail.baseBranch);
  expect(text).not.toContain("behind");
  expect(text).toContain("CI/CD");
  expect(text).toContain("Passed");
  expect(text).toContain("QA");
  expect(text).toContain("Review");
  expect(text).not.toContain("Deploy");
  const stage = screen.getByRole("button", { name: "Replay PR Health celebration" }).element();
  const checks = screen.getByRole("button", { name: /CI\/CD/ }).element();
  const { left, right, top } = stage.getBoundingClientRect();
  const section = stage.closest("[data-thread-details-pr-happy]")!.getBoundingClientRect();
  expect(top).toBeGreaterThanOrEqual(checks.getBoundingClientRect().bottom);
  expect((left + right) / 2).toBeCloseTo((section.left + section.right) / 2);
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/rest.png` });
  }
});

it("shows the details on hover", async () => {
  await using screen = await setup();
  await userEvent.hover(screen.getByRole("button", { name: /CI\/CD/ }));
  await expect.element(page.getByText("All checks have passed")).toBeVisible();
  await expect.element(page.getByText("11 skipped, 1 successful checks")).toBeVisible();
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/hover.png` });
  }
});

it("adds a Deploy tile beside the Base tile without cutting off either", async () => {
  data.deployment = {
    environment: "pr-environments",
    sha: HEAD,
    state: "success",
    createdAt: "2026-11-23T15:58:12Z",
    finishedAt: "2026-11-23T15:58:55Z",
    url: "https://github.com/o/r/actions/runs/1",
  };
  await using screen = await setup(vi.fn(), { baseComparison: "behind", behindBy: 3 });
  expect(screen.container.textContent).toContain("Deploy0:43");
  const base = screen.getByRole("button", { name: /Base/ }).element();
  expect(base.querySelector(".truncate:last-child")!.scrollWidth).toBeLessThanOrEqual(
    base.querySelector(".truncate:last-child")!.clientWidth,
  );
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/deploy.png` });
  }
  data.deployment = null;
});

it("adds a Base tile with how many commits the branch is behind", async () => {
  const onOpen = vi.fn();
  await using screen = await setup(onOpen, { baseComparison: "behind", behindBy: 3 });
  expect(screen.container.textContent).toContain("Base3 behind");
  await userEvent.hover(screen.getByRole("button", { name: /Base/ }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText(`3 commits behind ${detail.baseBranch}`)).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Open on GitHub" }));
  expect(onOpen).toHaveBeenCalledWith(expect.anything(), detail.url);
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/base.png` });
  }
});

it("shows an up-to-date Base tile and hides it once the pull request is closed", async () => {
  {
    await using screen = await setup(vi.fn(), { baseComparison: "up-to-date", behindBy: 0 });
    expect(screen.container.textContent).toContain("BaseUp to date");
  }
  await using closed = await setup(vi.fn(), {
    baseComparison: "behind",
    behindBy: 3,
    state: "closed",
  });
  expect(closed.container.textContent).not.toContain("Base");
});
