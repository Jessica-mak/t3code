import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { readNotificationSound, writeNotificationSound } from "../../notificationSoundStore";
import { chooseNotificationSound, previewNotificationSound } from "../../threadNotifications";
import { NotificationSoundSettings } from "./NotificationSoundSettings";

const update = vi.hoisted(() => vi.fn());
vi.mock(import("../../notificationSoundStore"), () => ({
  readNotificationSound: vi.fn(),
  writeNotificationSound: vi.fn(),
}));
vi.mock(import("../../threadNotifications"), async (original) => ({
  ...(await original()),
  chooseNotificationSound: vi.fn(),
  previewNotificationSound: vi.fn(),
}));
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: ((select: (settings: typeof DEFAULT_UNIFIED_SETTINGS) => unknown) =>
    select(DEFAULT_UNIFIED_SETTINGS)) as never,
  useUpdateScopedSettings: () => update,
}));

function setup() {
  vi.clearAllMocks();
  vi.mocked(readNotificationSound).mockResolvedValue(null);
  vi.mocked(chooseNotificationSound).mockResolvedValue("saved");
  vi.mocked(writeNotificationSound).mockResolvedValue(true);
}

it("chooses, plays and resets the sound for an individual alert", async () => {
  setup();
  await using screen = await render(<NotificationSoundSettings />);
  const row = screen.getByRole("group", { name: "QA results" });
  const choose = row.getByRole("button", { name: "Choose sound…" });
  const reset = row.getByRole("button", { name: "Reset to default" });
  const input = row.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  using picker = vi.spyOn(input, "click").mockImplementation(() => undefined);
  await expect.element(reset).toBeDisabled();

  await choose.click();
  expect(picker).toHaveBeenCalledOnce();
  await userEvent.upload(input, new File(["audio"], "my-alert.wav", { type: "audio/wav" }));
  await expect.element(screen.getByText("my-alert.wav")).toBeInTheDocument();
  expect(chooseNotificationSound).toHaveBeenCalledWith("qaResults", expect.any(File));

  await row.getByRole("button", { name: "Play" }).click();
  expect(previewNotificationSound).toHaveBeenCalledWith("qaResults");
  await reset.click();
  await expect.element(screen.getByText("my-alert.wav")).not.toBeInTheDocument();
  expect(writeNotificationSound).toHaveBeenCalledWith("qaResults", null);

  const toggle = row.getByRole("switch", { name: "QA results" });
  await expect.element(toggle).toBeChecked();
  await toggle.click();
  expect(update).toHaveBeenCalledWith({ qaResultsNotificationsEnabled: false });
  await expect
    .element(screen.getByRole("group", { name: "Thread completion" }).getByRole("switch"))
    .not.toBeInTheDocument();
});
