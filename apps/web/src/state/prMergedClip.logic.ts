import type { PullRequestState } from "@t3tools/contracts/pullRequest";

export function observePullRequestMerge(
  previous: PullRequestState | undefined,
  incoming: PullRequestState,
  mergedBeforeSession = false,
) {
  return {
    state: previous === "merged" ? previous : incoming,
    play:
      !mergedBeforeSession &&
      previous !== undefined &&
      previous !== "merged" &&
      incoming === "merged",
  };
}
