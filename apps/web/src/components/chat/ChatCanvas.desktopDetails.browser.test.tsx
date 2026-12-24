import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import css from "../../index.css?inline";
import { useRightPanelStore } from "../../rightPanelStore";
import { CustomSettingsPanel } from "../settings/CustomSettingsPanel";
import { PopoverCreateHandle } from "../ui/popover";
import { createChatCanvasStore } from "./canvasStore";
import { ChatCanvas } from "./ChatCanvas";
import { ThreadDetailsCard } from "./ThreadDetailsCard";

vi.mock(import("../../env"), () => ({ isElectron: true }));

it("docks details across desktop chats and keeps them visible when the canvas narrows", async () => {
  using cleanup = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  cleanup.defer(() => style.remove());
  const store = createChatCanvasStore();
  const handle = PopoverCreateHandle();
  const anchor = { current: null };
  const threadA: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread-a"),
  };
  const threadB: ScopedThreadRef = { ...threadA, threadId: ThreadId.make("thread-b") };
  const rightPanel = useRightPanelStore.getState();
  cleanup.defer(() => {
    useRightPanelStore.setState({
      desktopThreadPanelOpen: rightPanel.desktopThreadPanelOpen,
      threadPanelVisibilityByThreadKey: rightPanel.threadPanelVisibilityByThreadKey,
    });
  });
  // A thread previously closed in the old per-thread layout still opens on desktop.
  rightPanel.setThreadPanelOpen(threadB, "inline", false);

  const chat = (threadRef: ScopedThreadRef, width: number) => (
    <div style={{ display: "flex", flexDirection: "column", width, height: 620 }}>
      <ChatCanvas
        store={store}
        threadRef={threadRef}
        preview={null}
        composerOverlayElement={null}
        rightPanelOpen={false}
        data-testid="chat-canvas"
      >
        <button type="button" style={{ alignSelf: "start" }}>
          Click the chat
        </button>
        <button
          type="button"
          style={{ alignSelf: "start" }}
          onClick={() => rightPanel.toggleThreadPanel(threadRef, "inline")}
        >
          Toggle thread details
        </button>
        <ThreadDetailsCard
          threadRef={threadRef}
          anchor={anchor}
          handle={handle}
          contentKey="fixture"
        >
          {() => <p>Details for {threadRef.threadId}</p>}
        </ThreadDetailsCard>
      </ChatCanvas>
    </div>
  );

  await using screen = await render(chat(threadA, 1100));
  const details = page.getByRole("region", { name: "Thread details" });
  await expect.element(details).toHaveAttribute("data-thread-details-panel", "inline");

  await screen.rerender(chat(threadA, 620));
  await expect.poll(() => store.getState().measurements.width).toBe(620);
  await page.getByRole("button", { name: "Click the chat" }).click();
  await expect.element(details).toBeVisible();
  await expect.element(details).toHaveAttribute("data-thread-details-panel", "inline");
  const canvasBounds = page.getByTestId("chat-canvas").element().getBoundingClientRect();
  const cardBounds = details.element().getBoundingClientRect();
  expect(canvasBounds.right - cardBounds.right).toBe(12);
  expect(cardBounds.left).toBeGreaterThan(canvasBounds.left);

  await screen.rerender(chat(threadB, 620));
  await expect.element(page.getByText("Details for thread-b")).toBeVisible();

  await using _settings = await render(<CustomSettingsPanel />, { router: "/settings/custom" });
  const dockSetting = page.getByRole("switch", { name: "Docked thread details" });
  await expect.element(dockSetting).toBeChecked();
  await dockSetting.click();
  await screen.rerender(chat(threadA, 620));
  await expect.element(details).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Toggle thread details" }).click();
  await expect.element(dockSetting).toBeChecked();
  await expect.element(details).toBeVisible();
});
