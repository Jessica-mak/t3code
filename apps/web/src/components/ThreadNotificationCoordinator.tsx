import { getMessages, msg, mSource } from "gt-react";
import type { MessageResolver } from "../i18n/messages";
import {
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
  presentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { AnyRouter } from "@tanstack/react-router";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopThreadNotification,
  DesktopThreadNotificationTarget,
} from "@t3tools/contracts/ipc";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import { monitorHoldsWakeCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";

import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
} from "../hooks/useSettings";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { isWindowsPlatform, randomUUID } from "../lib/utils";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { environmentSummaries, environmentUnreachableAtom } from "../state/presentation";
import { pullRequestEnvironment } from "../state/pullRequests";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  notificationKindEnabled,
  playNotificationSound,
  setNotificationBadge,
  threadNotificationTag,
  unlockNotificationAudio,
} from "../threadNotifications";
import { resolveBackgroundThreadRequest } from "./backgroundThreadAnnouncement";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  createThreadNotificationGate,
  isSnoozedForNotification,
  type ThreadNotificationKind,
  type ThreadNotificationObservation,
} from "./ThreadNotificationCoordinator.logic";
import {
  canNotifyPullRequest,
  newerQaResults,
  newestPullRequestTarget,
  pullRequestAlerts,
  pullRequestNotificationKey,
  type PullRequestAlert,
} from "./pullRequestNotifications.logic";
import { pullRequestPanelReference } from "./pullRequest/usePullRequestDetail";
import { isThreadPoppedOut, isThreadPopoutFocused, revealThreadPopout } from "../threadPopoutStore";
import { toastManager } from "./ui/toast";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../sidebarProjectGrouping";
import { useUiStateStore } from "../uiStateStore";
import { environmentProjects } from "../state/projects";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";

interface NotificationState extends ThreadNotificationObservation {
  readonly raw: OrchestrationV2ThreadShell;
  /** A captain or parent that answers its requests. */
  readonly underParent: boolean;
  readonly subagentRequest: PendingSubagentRequest | null;
  readonly thread: EnvironmentThreadShell;
  readonly status: ThreadListStatus;
}

type ToastId = ReturnType<typeof toastManager.add>;
/** A shown notification; on Windows desktop it lives in the main process and has no events here. */
type PendingNotification = Pick<Notification, "close"> &
  Partial<Pick<Notification, "addEventListener">> & { nativeId?: string };

interface PullRequestTarget {
  readonly environmentId: EnvironmentId;
  readonly state: NotificationState;
  readonly link: ThreadPullRequestLink;
  readonly snapshot: ThreadPullRequestSnapshot;
}

interface ObservedPullRequest {
  snapshot: ThreadPullRequestSnapshot;
  qaAfter: number;
  qaRequestedThrough: number;
  qaRequest: { controller: AbortController; environmentId: EnvironmentId } | null;
}

const RESTING_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "idle",
  "completed",
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

/** No run is working or queued, and no background work holds the last run's completion. */
const isAtRest = (thread: OrchestrationV2ThreadShell) =>
  RESTING_STATUSES.has(thread.status) && (thread.pendingBackgroundTasks ?? []).length === 0;

/** Whether the row shows a run that ended after the one in the older row. A rollback shows an earlier one. */
const hasNewerResult = (older: OrchestrationV2ThreadShell, row: OrchestrationV2ThreadShell) =>
  row.latestRunId !== older.latestRunId &&
  (row.latestRunCompletedAt?.epochMilliseconds ?? -Infinity) >
    (older.latestRunCompletedAt?.epochMilliseconds ?? -Infinity);

/** Stands in for a resting side chat's prior state once a newer result lands. */
const NOTHING_ANNOUNCED: ThreadNotificationObservation = {
  attention: null,
  requestId: null,
  settled: false,
  completedAt: null,
  backgroundWake: false,
};

interface WatchedEnvironment {
  unsubscribe: () => void;
  previous: Map<ThreadId, NotificationState>;
  /** Side chats at rest since first seen. Their rows stay underived until a new run shows. */
  readonly restingSideChats: Map<ThreadId, OrchestrationV2ThreadShell>;
  reconnecting: boolean;
  pullRequests: Map<string, PullRequestTarget[]>;
  readonly gate: ReturnType<typeof createThreadNotificationGate<ThreadId>>;
}

/**
 * Turns thread status transitions in every connected environment into sounds, in-app toasts,
 * and desktop notifications, and keeps the dock badge in step with the unread ones.
 */
export function startThreadNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const pending = new Map<
    string,
    {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      notification: PendingNotification;
      visitedAtMs: number;
    }
  >();
  const badged = new Set<string>();
  const macDesktop = window.desktopBridge?.getClientPlatform() === "darwin";
  const watched = new Map<EnvironmentId, WatchedEnvironment>();
  const observedPullRequests = new Map<string, ObservedPullRequest>();
  const windowsDesktop = window.desktopBridge?.getClientPlatform() === "win32";
  const nativeNotifications = windowsDesktop
    ? window.desktopBridge?.threadNotifications
    : undefined;
  let notificationSequence = 0;
  let excludedEnvironmentIds: ReadonlySet<EnvironmentId> = new Set();
  let scopedProjectKeys: ReadonlySet<string> | null = null;
  const inSidebarScope = (
    environmentId: EnvironmentId,
    thread: Pick<EnvironmentThreadShell, "projectId">,
  ) =>
    !excludedEnvironmentIds.has(environmentId) &&
    (scopedProjectKeys === null || scopedProjectKeys.has(`${environmentId}:${thread.projectId}`));

  const activeThread = () =>
    (router.state.matches.at(-1)?.params ?? {}) as {
      environmentId?: EnvironmentId;
      threadId?: ThreadId;
    };
  /** The thread in the open tab of the route thread's panel. */
  const activePanelThreadId = (byThreadKey = useRightPanelStore.getState().byThreadKey) => {
    const { environmentId, threadId } = activeThread();
    if (environmentId === undefined || threadId === undefined) return null;
    const activeRef = { environmentId, threadId };
    if (isThreadPoppedOut(activeRef)) return null;
    const surface = selectActiveRightPanelSurface(byThreadKey, activeRef);
    return surface?.kind === "thread" ? surface.threadId : null;
  };
  /** Whether the main window shows the thread: on its own route, or a side chat as the open panel tab. */
  const isOnScreen = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) => {
    const active = activeThread();
    if (active.environmentId !== environmentId || active.threadId === undefined) return false;
    if (active.threadId === thread.id) return true;
    return thread.lineage.sideChat === true && activePanelThreadId() === thread.id;
  };
  const visitedAtMs = (thread: EnvironmentThreadShell) =>
    thread.lastVisitedAt ? Date.parse(thread.lastVisitedAt) : Number.NEGATIVE_INFINITY;
  const forgetNotification = (tag: string, notification: PendingNotification) => {
    if (pending.get(tag)?.notification !== notification) return;
    pending.delete(tag);
    if (badged.delete(tag)) setNotificationBadge(badged.size);
  };
  const trackNotification = (
    {
      tag,
      environmentId,
      threadId,
      visitedAtMs,
    }: Pick<DesktopThreadNotification, "tag" | "environmentId" | "threadId" | "visitedAtMs">,
    notification: PendingNotification,
    restoring = false,
  ) => {
    pending.get(tag)?.notification.close();
    pending.set(tag, {
      environmentId,
      threadId,
      notification,
      visitedAtMs: visitedAtMs ?? Number.NEGATIVE_INFINITY,
    });
    badged.add(tag);
    if (!restoring) setNotificationBadge(badged.size);
    if (macDesktop) {
      notification.addEventListener?.("close", () => forgetNotification(tag, notification));
    }
  };
  const closeVisitedPending = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) => {
    const tag = threadNotificationTag(environmentId, thread.id);
    const entry = pending.get(tag);
    if (entry === undefined || !(visitedAtMs(thread) > entry.visitedAtMs)) return;
    // Refocusing the already-open thread also marks it visited.
    if (macDesktop) {
      if (
        (document.hasFocus() && isOnScreen(environmentId, thread)) ||
        isThreadPopoutFocused(entry)
      )
        return;
    }
    entry.notification.close();
    forgetNotification(tag, entry.notification);
  };
  // Toast ids by thread key, so hiding or opening a thread, or removing its environment, closes them.
  const openToasts = new Map<string, Array<ToastId>>();
  const forgetToast = (key: string, toastId: ToastId) => {
    const remaining = (openToasts.get(key) ?? []).filter((id) => id !== toastId);
    if (remaining.length === 0) openToasts.delete(key);
    else openToasts.set(key, remaining);
  };
  const closeToasts = (shouldClose: (key: string) => boolean) => {
    for (const [key, toastIds] of openToasts) {
      if (!shouldClose(key)) continue;
      for (const toastId of toastIds) toastManager.close(toastId);
      openToasts.delete(key);
    }
  };
  const closeMatchingNotifications = (shouldClose: (key: string) => boolean) => {
    closeToasts(shouldClose);
    const count = badged.size;
    for (const [tag, entry] of pending) {
      if (!shouldClose(threadKey(entry))) continue;
      entry.notification.close();
      pending.delete(tag);
      badged.delete(tag);
    }
    if (count !== badged.size) setNotificationBadge(badged.size);
  };
  const closeThreadNotifications = (environmentId: EnvironmentId, threadId: ThreadId) => {
    const opened = threadKey({ environmentId, threadId });
    closeToasts((key) => key === opened);
    if (macDesktop) {
      const tag = threadNotificationTag(environmentId, threadId);
      const entry = pending.get(tag);
      if (entry && !badged.has(tag)) {
        entry.notification.close();
        forgetNotification(tag, entry.notification);
      }
    }
  };
  const closePanelThreadNotifications = () => {
    const { environmentId } = activeThread();
    const threadId = activePanelThreadId();
    if (environmentId === undefined || threadId === null) return;
    closeThreadNotifications(environmentId, threadId);
  };
  const closeOpenedThreadNotifications = () => {
    const { environmentId, threadId } = activeThread();
    if (environmentId === undefined || threadId === undefined) return;
    closeThreadNotifications(environmentId, threadId);
    closePanelThreadNotifications();
  };
  // A notification shown before the tag filter turned on must not stay on screen. While hiding,
  // one whose thread left the live list (archived) cannot be judged, so it closes too.
  const closeHiddenPending = () => {
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    const live = registry.get(environmentThreadShells.anyEnvironmentHidingAtom)
      ? new Set(registry.get(environmentThreadShells.threadRefsAtom).map(threadKey))
      : null;
    const shouldClose = (key: string) => {
      if (hidden.has(key)) return true;
      const ref = parseThreadKey(key);
      if (excludedEnvironmentIds.has(ref.environmentId)) return true;
      const entry = watched.get(ref.environmentId);
      // Restored Windows notifications can precede both discovery and the first live snapshot.
      if (nativeNotifications && (!entry || entry.reconnecting)) return false;
      const thread =
        entry?.previous.get(ref.threadId)?.thread ?? entry?.restingSideChats.get(ref.threadId);
      return (
        (live !== null && !live.has(key)) ||
        (scopedProjectKeys !== null && (!thread || !inSidebarScope(ref.environmentId, thread)))
      );
    };
    closeMatchingNotifications(shouldClose);
  };
  const clearBadge = () => {
    badged.clear();
    setNotificationBadge(0);
  };
  const clearPending = () => {
    for (const { notification } of pending.values()) notification.close();
    pending.clear();
    clearBadge();
  };
  // macOS can focus T3 before Notification Center finishes delivery. Withdrawing then
  // leaves an empty banner with no click target. Let the user open or dismiss it.
  const clearOnFocus = macDesktop ? clearBadge : clearPending;
  /** Resolves once the thread is on screen. */
  const openNotification = async (
    { environmentId, threadId, sideChatParentId }: Omit<DesktopThreadNotificationTarget, "id">,
    focusBrowser: boolean,
  ) => {
    const threadRef = { environmentId, threadId };
    if (revealThreadPopout(threadRef)) return;
    if (focusBrowser) window.focus();
    void window.desktopBridge?.revealWindow().catch(() => undefined);
    const entry = watched.get(environmentId);
    // A notification can launch the app before this environment connects.
    const thread =
      entry?.previous.get(threadId)?.thread ??
      entry?.restingSideChats.get(threadId) ??
      (sideChatParentId ? { lineage: { sideChat: true, parentThreadId: sideChatParentId } } : null);
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: resolveThreadOpenRoute(threadRef, thread, false),
    });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  };
  const presentBrowserNotification = (input: Omit<DesktopThreadNotification, "id">) => {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const { tag } = input;
    try {
      const notification = new Notification(input.title, {
        body: input.body,
        // Closing the previous banner must not withdraw its replacement with the same native ID.
        tag:
          isWindowsPlatform(navigator.platform) || macDesktop
            ? `${tag}-${(notificationSequence += 1)}`
            : tag,
        silent: true,
        // Electron on Windows drops clicks after a toast moves into Notification Center.
        requireInteraction: input.completion && windowsDesktop,
      });
      trackNotification(input, notification);
      notification.addEventListener("click", () => {
        notification.close();
        forgetNotification(tag, notification);
        void openNotification(input, true);
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };
  const fallback = (input: DesktopThreadNotification) => {
    const current = pending.get(input.tag)?.notification;
    if (current?.nativeId !== input.id) return;
    presentBrowserNotification(input);
    forgetNotification(input.tag, current);
  };
  const nativeHandle = (nativeId: string) => ({
    nativeId,
    close: () => {
      void nativeNotifications?.close(nativeId).catch(() => undefined);
    },
  });
  const stopNativeEvents = nativeNotifications?.onEvent((event) => {
    if (event.type === "failed") return fallback(event.notification);
    if (event.type === "restore") {
      const hydrated = isClientSettingsHydrated();
      const disabled = hydrated && !hasDesktopNotifications(getClientSettings().notificationMode);
      for (const input of event.notifications) {
        if (pending.has(input.tag)) continue;
        const notification = nativeHandle(input.id);
        if (disabled) {
          notification.close();
          continue;
        }
        trackNotification(input, notification, true);
      }
      if (!hydrated) return;
      pruneRemovedEnvironments();
      for (const [id, entry] of watched) {
        if (!entry.reconnecting) reconcileNativeNotifications(id, entry);
      }
      closeHiddenPending();
      setNotificationBadge(badged.size);
      return;
    }
    const { id, environmentId, threadId } = event.target;
    const tag = threadNotificationTag(environmentId, threadId);
    const entry = pending.get(tag);
    if (entry?.notification.nativeId === id) forgetNotification(tag, entry.notification);
    // Until it is closed, the desktop app opens the thread again if this renderer crashes.
    void openNotification(event.target, false).then(nativeHandle(id).close);
  });

  const present = (
    environmentId: EnvironmentId,
    state: NotificationState,
    event: ThreadNotificationKind | PullRequestAlert,
    m: MessageResolver,
    pullRequestKey?: string,
  ) => {
    const { thread, status } = state;
    const kind = typeof event === "string" ? event : event.kind;
    if (
      !inSidebarScope(environmentId, thread) ||
      registry
        .get(environmentThreadShells.hiddenThreadKeysAtom)
        .has(threadKey({ environmentId, threadId: thread.id }))
    )
      return;
    const settings = getClientSettings();
    if (!notificationKindEnabled(kind, settings)) return;
    const { notificationMode, inAppNotificationsEnabled, notificationsOnlyWhenNeeded } = settings;
    // Only when needed quiets sounds and system notifications for finished turns; toasts are their own setting.
    const mode =
      kind === "completion" &&
      !resolveThreadAlertKinds(notificationsOnlyWhenNeeded).notifyOnCompletion
        ? "off"
        : notificationMode;
    const title =
      kind === "completion"
        ? m(msg("Thread completed"))
        : kind !== "input"
          ? thread.title
          : status === "approval"
            ? m(msg("Approval needed"))
            : status === "request"
              ? m(msg("Guest request"))
              : m(msg("Input needed"));
    let body = thread.title;
    switch (event) {
      case "failed":
        body =
          status === "limited"
            ? m(msg("Thread hit a usage limit."))
            : m(msg("Thread stopped with an error."));
        break;
      case "input":
      case "completion":
        break;
      default:
        switch (event.kind) {
          case "prChecksFailed":
            body = m(msg("Pull request checks failed."));
            break;
          case "prMerged":
            body = m(msg("Pull request merged."));
            break;
          case "prReview":
            body = event.approved
              ? m(msg("Pull request approved."))
              : m(msg("Changes requested on the pull request."));
            break;
          case "qaResults":
            body = m(msg`QA: ${{ passed: event.passed }} of ${{ total: event.total }} passed`);
            break;
        }
    }
    const success = kind === "completion" || kind === "prMerged";
    const error = (kind === "failed" && status === "failed") || kind === "prChecksFailed";
    if (hasNotificationSound(mode)) {
      void playNotificationSound(kind, () => {
        const current = getClientSettings();
        return (
          notificationKindEnabled(kind, current) && hasNotificationSound(current.notificationMode)
        );
      });
    }
    const threadRef = { environmentId, threadId: thread.id };
    // A thread watched in its own focused window needs no toast or OS notification.
    if (isThreadPopoutFocused(threadRef)) return;
    const openThread = () =>
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: resolveThreadOpenRoute(threadRef, thread, false),
      });
    if (
      inAppNotificationsEnabled &&
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      // The main window has only a placeholder for a popped-out thread.
      (!isOnScreen(environmentId, thread) || isThreadPoppedOut(threadRef))
    ) {
      const toastKey = threadKey({ environmentId, threadId: thread.id });
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(toastKey, toastId),
        type: success ? "success" : error ? "error" : "warning",
        title,
        description: body,
        data: {
          hideCopyButton: true,
          leadingIcon: success ? (
            <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
          ) : kind === "input" && status === "approval" ? (
            <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
          ) : error ? (
            <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
          ) : kind === "failed" ? (
            <CircleAlertIcon aria-hidden className="size-4 text-warning-foreground" />
          ) : (
            <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
          ),
        },
        actionProps: {
          children: m(msg("Open thread")),
          onClick: () => {
            toastManager.close(toastId);
            if (revealThreadPopout(threadRef)) return;
            openThread();
          },
        },
      });
      openToasts.set(toastKey, [...(openToasts.get(toastKey) ?? []), toastId]);
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      (document.visibilityState === "visible" && document.hasFocus())
    )
      return;
    const input = {
      tag: threadNotificationTag(
        environmentId,
        thread.id,
        pullRequestKey === undefined ? undefined : `${pullRequestKey}:${kind}`,
      ),
      environmentId,
      threadId: thread.id,
      sideChatParentId: thread.lineage.sideChat ? thread.lineage.parentThreadId : null,
      title,
      body,
      visitedAtMs: thread.lastVisitedAt ? visitedAtMs(thread) : null,
      completion: kind === "completion",
    };
    if (!nativeNotifications) return presentBrowserNotification(input);
    const native = { ...input, id: randomUUID(), body: input.body.slice(0, 1024) };
    trackNotification(native, nativeHandle(native.id));
    void nativeNotifications
      .show(native)
      .then((accepted) => {
        if (!accepted) fallback(native);
      })
      .catch(() => fallback(native));
  };

  const eligiblePullRequestTarget = (key: string, now: number) => {
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    for (const entry of watched.values()) {
      if (entry.reconnecting) continue;
      const target = entry.pullRequests.get(key)?.find(({ environmentId, state }) =>
        canNotifyPullRequest({
          archived: state.thread.archivedAt !== null,
          snoozed: isSnoozedForNotification(state.thread, null, now),
          hidden: hidden.has(threadKey({ environmentId, threadId: state.thread.id })),
        }),
      );
      if (target) return target;
    }
  };

  const readQa = (key: string, observed: ObservedPullRequest) => {
    const { snapshot } = observed;
    const through = Date.parse(snapshot.updatedAt ?? "");
    if (
      observed.qaRequest ||
      snapshot.state !== "open" ||
      !(through > observed.qaRequestedThrough) ||
      !getClientSettings().qaResultsNotificationsEnabled
    )
      return;
    const target = eligiblePullRequestTarget(key, Date.now());
    if (!target) return;

    const { environmentId, state, link } = target;
    const atom = pullRequestEnvironment.activity({
      environmentId,
      input: pullRequestPanelReference({ ...link, projectId: state.raw.projectId }),
    });
    const controller = new AbortController();
    observed.qaRequest = { controller, environmentId };
    observed.qaRequestedThrough = through;
    const current = registry.get(atom);
    if (!current.waiting) registry.refresh(atom);
    void Effect.runPromise(AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }), {
      signal: controller.signal,
    })
      .then(
        ({ comments }) => {
          if (controller.signal.aborted || observed.snapshot.state !== "open") return;
          const result = newerQaResults(comments, observed.qaAfter);
          if (!result) return;
          observed.qaAfter = result.createdAt;
          const destination = eligiblePullRequestTarget(key, Date.now());
          if (!destination) return;
          void getMessages().then((m) =>
            present(destination.environmentId, destination.state, result.alert, m, key),
          );
        },
        () => undefined,
      )
      .finally(() => {
        if (observed.qaRequest?.controller !== controller) return;
        observed.qaRequest = null;
        if (!controller.signal.aborted) readQa(key, observed);
      });
  };

  const observePullRequests = (
    entry: WatchedEnvironment,
    next: Map<string, PullRequestTarget[]>,
    baseline: boolean,
    now: number,
  ) => {
    const prior = entry.pullRequests;
    entry.pullRequests = next;
    for (const [key, targets] of next) {
      const observed = observedPullRequests.get(key);
      const newest = newestPullRequestTarget(targets, observed?.snapshot);
      if (!newest) continue;
      const { snapshot } = newest;
      const updatedAt = Date.parse(snapshot.updatedAt ?? snapshot.syncedAt);
      if (!observed) {
        observedPullRequests.set(key, {
          snapshot,
          qaAfter: updatedAt,
          qaRequestedThrough: updatedAt,
          qaRequest: null,
        });
        continue;
      }
      const previous = observed.snapshot;
      observed.snapshot = snapshot;
      const target = baseline ? undefined : eligiblePullRequestTarget(key, now);
      if (target) {
        const alerts = pullRequestAlerts(previous, snapshot);
        if (alerts.length > 0) {
          void getMessages().then((m) => {
            for (const alert of alerts) present(target.environmentId, target.state, alert, m, key);
          });
        }
      }
      if (
        !target ||
        snapshot.state !== "open" ||
        !getClientSettings().qaResultsNotificationsEnabled
      ) {
        observed.qaAfter = Math.max(observed.qaAfter, updatedAt);
        observed.qaRequestedThrough = Math.max(observed.qaRequestedThrough, updatedAt);
      } else if (
        Date.parse(snapshot.updatedAt ?? "") > Date.parse(previous.updatedAt ?? previous.syncedAt)
      ) {
        readQa(key, observed);
      }
    }
    for (const key of prior.keys()) {
      if (next.has(key) || [...watched.values()].some((other) => other.pullRequests.has(key)))
        continue;
      observedPullRequests.get(key)?.qaRequest?.controller.abort();
      observedPullRequests.delete(key);
    }
  };

  function reconcileNativeNotifications(environmentId: EnvironmentId, entry: WatchedEnvironment) {
    for (const [tag, item] of pending) {
      if (!item.notification.nativeId || item.environmentId !== environmentId) continue;
      const raw =
        entry.previous.get(item.threadId)?.raw ?? entry.restingSideChats.get(item.threadId);
      if (
        raw &&
        !raw.archivedAt &&
        inSidebarScope(environmentId, raw) &&
        (raw.lastVisitedAt?.epochMilliseconds ?? -Infinity) <= item.visitedAtMs
      )
        continue;
      item.notification.close();
      forgetNotification(tag, item.notification);
    }
  }

  const observeThreads = (
    environmentId: EnvironmentId,
    entry: WatchedEnvironment,
    threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const previous = entry.previous;
    const next = new Map<ThreadId, NotificationState>();
    // A parent here also hears of what its tasks on linked environments ask.
    const subagentRequests = registry.get(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
    );
    const delegatedUnderParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const changed: Array<[ThreadNotificationObservation | undefined, NotificationState]> = [];
    let restingCount = 0;
    for (const rawThread of threads) {
      const sideChat = rawThread.lineage.sideChat === true;
      const underParent =
        !sideChat &&
        isShownUnderParent(
          { environmentId, threadId: rawThread.id },
          rawThread.lineage,
          delegatedUnderParent,
        );
      // A captain on another machine does not hear of turns it did not start, such as a schedule's.
      if (underParent && rawThread.delegatedFrom?.claimId === undefined) continue;
      const prior = previous.get(rawThread.id);
      let newResult = false;
      if (sideChat && prior === undefined) {
        const resting = entry.restingSideChats.get(rawThread.id);
        newResult = resting !== undefined && hasNewerResult(resting, rawThread);
        if (!newResult && isAtRest(rawThread)) {
          entry.restingSideChats.set(rawThread.id, rawThread);
          restingCount += 1;
          continue;
        }
        entry.restingSideChats.delete(rawThread.id);
      }
      const subagentRequest = subagentRequests.get(rawThread.id) ?? null;
      if (
        !entry.reconnecting &&
        prior?.raw === rawThread &&
        prior.underParent === underParent &&
        prior.subagentRequest === subagentRequest
      ) {
        next.set(rawThread.id, prior);
        continue;
      }
      const thread = presentThreadShell(environmentId, rawThread, subagentRequest);
      // A waiting guest must not hide a side chat's result, or answering them announces it again.
      let status = resolveThreadListStatus(
        sideChat ? { ...thread, pendingGuestMessageCount: 0 } : thread,
      );
      if (status === "ready" && thread.latestRun?.status === "failed") status = "failed";
      // Requests of a side chat, and of a captain's thread, notify through its parent.
      const needsAttention =
        status === "failed" ||
        status === "limited" ||
        (!sideChat &&
          !underParent &&
          (status === "input" ||
            status === "action" ||
            status === "request" ||
            status === "approval"));
      const failed = status === "failed" || status === "limited";
      const requestId =
        needsAttention && !failed ? resolveBackgroundThreadRequest(thread).requestId : null;
      // Queued messages become the latest run while a request stays pending, so a request
      // with an id is keyed by that id alone and announces once.
      const attention = !needsAttention
        ? null
        : requestId !== null
          ? `${status}:${requestId}`
          : `${thread.latestRun?.runId ?? ""}:${status}`;
      const completed = status === "ready" && thread.latestRun?.status === "completed";
      const settled =
        completed && (hasUnseenPermissionDenial(thread) || !monitorHoldsWakeCompletion(rawThread));
      const parsedCompletedAt = Date.parse(thread.latestRun?.completedAt ?? "");
      const completedAt = Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null;
      const state = {
        raw: rawThread,
        underParent,
        subagentRequest,
        thread,
        status,
        attention,
        attentionKind: failed ? ("failed" as const) : ("input" as const),
        requestId,
        settled,
        completedAt: settled ? completedAt : null,
        backgroundWake: rawThread.latestRunBackgroundWake === true,
      };
      next.set(thread.id, state);
      changed.push([newResult ? NOTHING_ANNOUNCED : prior, state]);
      closeVisitedPending(environmentId, thread);
    }
    if (entry.restingSideChats.size > restingCount) {
      const listed = new Set(threads.map((thread) => thread.id));
      for (const threadId of entry.restingSideChats.keys()) {
        if (!listed.has(threadId)) entry.restingSideChats.delete(threadId);
      }
    }
    const reconnecting = entry.reconnecting;
    entry.reconnecting = false;
    entry.previous = next;
    if (nativeNotifications) reconcileNativeNotifications(environmentId, entry);
    entry.gate.retain(new Set(next.keys()));
    const now = Date.now();
    const pullRequests = new Map<string, PullRequestTarget[]>();
    for (const state of next.values()) {
      for (const link of state.raw.pullRequests ?? []) {
        if (link.source === "stack-dismissed" || link.snapshot === null) continue;
        const key = pullRequestNotificationKey(link);
        const target = { environmentId, state, link, snapshot: link.snapshot };
        const links = pullRequests.get(key);
        if (links) links.push(target);
        else pullRequests.set(key, [target]);
      }
    }
    observePullRequests(entry, pullRequests, reconnecting, now);
    for (const [prior, state] of changed) {
      entry.gate.observe(
        state.thread.id,
        // A side chat's result that landed while offline is still announced.
        reconnecting && state.attentionKind === "failed" && prior !== NOTHING_ANNOUNCED
          ? undefined
          : prior,
        state,
        {
          archived: state.thread.archivedAt !== null,
          quiet:
            state.raw.latestRunStopRequested === true ||
            state.raw.latestRunQuiet === true ||
            !inSidebarScope(environmentId, state.thread),
          snoozed: isSnoozedForNotification(state.thread, state.completedAt, now),
        },
      );
    }
  };

  const watchEnvironment = (environmentId: EnvironmentId) => {
    const entry: WatchedEnvironment = {
      previous: new Map(),
      restingSideChats: new Map(),
      reconnecting: true,
      pullRequests: new Map(),
      unsubscribe: () => {},
      gate: createThreadNotificationGate<ThreadId>((threadId, gateKind) => {
        const state = entry.previous.get(threadId);
        if (!state) return;
        // A run that ended on blocked tool calls alerts like a finished one, but asks for the user.
        const kind = hasUnseenPermissionDenial(state.thread) ? "input" : gateKind;
        void getMessages().then((m) => {
          if (watched.get(environmentId) !== entry) return;
          const current = entry.previous.get(threadId);
          if (current && visitedAtMs(current.thread) <= visitedAtMs(state.thread)) {
            present(environmentId, state, kind, m);
          }
        });
      }),
    };
    watched.set(environmentId, entry);
    const abortQa = () => {
      for (const key of entry.pullRequests.keys()) {
        const observed = observedPullRequests.get(key);
        if (observed?.qaRequest?.environmentId !== environmentId) continue;
        observed.qaRequest.controller.abort();
        observed.qaRequest = null;
        observed.qaAfter = Math.max(observed.qaAfter, observed.qaRequestedThrough);
      }
    };
    let threads: ReadonlyArray<OrchestrationV2ThreadShell> | null = null;
    const unsubscribeShell = registry.subscribe(
      environmentShell.stateValueAtom(environmentId),
      (shell) => {
        const nextThreads =
          shell.status === "live" && Option.isSome(shell.snapshot)
            ? shell.snapshot.value.threads
            : null;
        if (nextThreads !== null) {
          // Cursor and project events keep the thread snapshot. Requests and delegated
          // visibility are subscribed separately, so changes there still get observed.
          if (threads === nextThreads) return;
          threads = nextThreads;
          observeThreads(environmentId, entry, threads);
          return;
        }
        // Clear the comparison on disconnect so a reconnect observes even the same rows.
        threads = null;
        entry.reconnecting = true;
        abortQa();
        entry.gate.pause();
      },
      { immediate: true },
    );
    const reobserve = () => {
      if (threads !== null) observeThreads(environmentId, entry, threads);
    };
    const unsubscribeRequests = registry.subscribe(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
      reobserve,
    );
    const unsubscribeDelegated = registry.subscribe(
      environmentThreadShells.delegatedUnderParentAtom,
      reobserve,
    );
    entry.unsubscribe = () => {
      unsubscribeShell();
      unsubscribeRequests();
      unsubscribeDelegated();
      entry.gate.clear();
      abortQa();
      observePullRequests(entry, new Map(), true, Date.now());
    };
  };

  const syncEnvironments = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = notificationMode !== "off" || inAppNotificationsEnabled;
    if (!enabled) closeToasts(() => true);
    const environmentIds = enabled ? registry.get(environmentSummaries.environmentIdsAtom) : [];
    const activeIds = new Set(environmentIds);
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (!watched.has(environmentId)) watchEnvironment(environmentId);
    }
  };

  const pruneRemovedEnvironments = () => {
    const activeIds = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    closeMatchingNotifications((key) => {
      const { environmentId } = parseThreadKey(key);
      if (activeIds.has(environmentId)) return false;
      return (
        !nativeNotifications ||
        watched.has(environmentId) ||
        registry.get(environmentUnreachableAtom(environmentId))
      );
    });
  };

  // Listeners that only exist for some notification modes, rebuilt when the mode changes.
  let appliedMode: ClientSettings["notificationMode"] | null = null;
  let stopModeListeners = () => {};
  const applyMode = () => {
    const nextMode = getClientSettings().notificationMode;
    if (nextMode === appliedMode) return;
    stopModeListeners();
    if (appliedMode !== null || !hasDesktopNotifications(nextMode)) clearPending();
    else setNotificationBadge(badged.size);
    appliedMode = nextMode;
    const stops: Array<() => void> = [];
    if (hasDesktopNotifications(nextMode)) {
      const unsubscribeBadgeClear = window.desktopBridge?.onNotificationBadgeClear(clearOnFocus);
      window.addEventListener("focus", clearOnFocus);
      stops.push(() => {
        unsubscribeBadgeClear?.();
        window.removeEventListener("focus", clearOnFocus);
        clearPending();
      });
    }
    if (hasNotificationSound(nextMode)) {
      // Electron's default autoplay policy needs no gesture, unlike browsers.
      if (window.desktopBridge) unlockNotificationAudio();
      document.addEventListener("pointerdown", unlockNotificationAudio);
      document.addEventListener("keydown", unlockNotificationAudio);
      stops.push(() => {
        document.removeEventListener("pointerdown", unlockNotificationAudio);
        document.removeEventListener("keydown", unlockNotificationAudio);
      });
    }
    stopModeListeners = () => {
      for (const stop of stops) stop();
    };
  };

  const syncSidebarScope = () => {
    const { sidebarExcludedEnvironmentIds, sidebarProjectScopeKeys } = useUiStateStore.getState();
    excludedEnvironmentIds = new Set(sidebarExcludedEnvironmentIds);
    const settings = selectProjectGroupingSettings(getClientSettings());
    const groups = buildSidebarProjectSnapshots(
      {
        projects: registry.get(environmentProjects.projectsAtom),
        settings,
        excludedEnvironmentIds,
        groupScratchProjects: true,
        primaryEnvironmentId: registry.get(primaryEnvironmentIdAtom),
        resolveEnvironmentLabel: () => null,
      },
      mSource,
    );
    const scope = resolveSidebarProjectScope({
      groups,
      keys: sidebarProjectScopeKeys,
      settings,
    });
    scopedProjectKeys = scope.scopedProjectKeys;
    closeHiddenPending();
  };
  const unsubscribeSidebarScope = useUiStateStore.subscribe((state, previous) => {
    if (
      state.sidebarProjectScopeKeys !== previous.sidebarProjectScopeKeys ||
      state.sidebarExcludedEnvironmentIds !== previous.sidebarExcludedEnvironmentIds
    ) {
      syncSidebarScope();
    }
  });
  const unsubscribeProjects = [
    registry.subscribe(environmentProjects.projectsAtom, syncSidebarScope),
    registry.subscribe(primaryEnvironmentIdAtom, syncSidebarScope),
  ];
  const onSettings = () => {
    // A failed read leaves the default mode off. Only saved settings can withdraw retained toasts.
    if (nativeNotifications && !isClientSettingsHydrated()) return;
    syncSidebarScope();
    applyMode();
    if (nativeNotifications && pending.size > 0) pruneRemovedEnvironments();
    syncEnvironments();
  };
  const unsubscribeSettings = subscribeClientSettings(onSettings);
  const unsubscribeHydration = nativeNotifications && subscribeClientSettingsHydration(onSettings);
  const unsubscribeEnvironmentIds = registry.subscribe(
    environmentSummaries.environmentIdsAtom,
    () => {
      pruneRemovedEnvironments();
      syncEnvironments();
    },
  );
  const unsubscribeHidden = [
    registry.subscribe(environmentThreadShells.hiddenThreadKeysAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.anyEnvironmentHidingAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.threadRefsAtom, closeHiddenPending),
  ];
  const unsubscribeRoute = router.subscribe("onResolved", closeOpenedThreadNotifications);
  const unsubscribePanel = useRightPanelStore.subscribe((state, previous) => {
    if (state.byThreadKey === previous.byThreadKey) return;
    if (activePanelThreadId() !== activePanelThreadId(previous.byThreadKey)) {
      closePanelThreadNotifications();
    }
  });
  onSettings();

  void nativeNotifications?.setReady(true).catch(() => undefined);
  return () => {
    unsubscribeHydration?.();
    stopNativeEvents?.();
    void nativeNotifications?.setReady(false).catch(() => undefined);
    unsubscribeSettings();
    unsubscribeSidebarScope();
    for (const unsubscribe of unsubscribeProjects) unsubscribe();
    unsubscribeEnvironmentIds();
    for (const unsubscribe of unsubscribeHidden) unsubscribe();
    unsubscribeRoute();
    unsubscribePanel();
    for (const entry of watched.values()) entry.unsubscribe();
    watched.clear();
    stopModeListeners();
    closeToasts(() => true);
  };
}
