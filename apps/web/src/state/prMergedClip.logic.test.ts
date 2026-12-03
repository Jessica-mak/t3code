import { describe, expect, it } from "vite-plus/test";

import { observePullRequestMerge } from "./prMergedClip.logic";

describe("observePullRequestMerge", () => {
  it("never celebrates a PR first seen as merged, even after stale answers", () => {
    const first = observePullRequestMerge(undefined, "merged");
    expect(first).toEqual({ state: "merged", play: false });
    const stale = observePullRequestMerge(first.state, "open");
    expect(stale).toEqual(first);
    expect(observePullRequestMerge(stale.state, "merged")).toEqual(first);
  });

  it("does not celebrate a merge predating the session even after a stale open snapshot", () => {
    const merged = observePullRequestMerge("open", "merged", true);
    expect(merged).toEqual({ state: "merged", play: false });
    expect(observePullRequestMerge(merged.state, "merged").play).toBe(false);
  });

  it.each(["open", "closed"] as const)("celebrates a %s PR merging once", (state) => {
    const first = observePullRequestMerge(undefined, state);
    expect(first).toEqual({ state, play: false });
    const merged = observePullRequestMerge(first.state, "merged");
    expect(merged).toEqual({ state: "merged", play: true });
    expect(observePullRequestMerge(merged.state, "merged").play).toBe(false);
  });
});
