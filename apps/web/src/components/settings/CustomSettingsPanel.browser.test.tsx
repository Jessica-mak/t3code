import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { parseNewThreadLink } from "@t3tools/client-runtime/prompt-links";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { CustomSettingsPanel } from "./CustomSettingsPanel";

describe("CustomSettingsPanel", () => {
  it("picks the sidebar pet or hides it", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await using screen = await render(<CustomSettingsPanel />);
    const picker = screen.getByRole("combobox", { name: "Sidebar pet" });
    await expect.element(picker).toHaveTextContent("Volleyball duo");

    await picker.click();
    await page.getByRole("option", { name: "Off" }).click();
    await expect.element(picker).toHaveTextContent("Off");
    expect(getClientSettings().chatCompanionEnabled).toBe(false);

    await picker.click();
    await page.getByRole("option", { name: "Volleyball duo" }).click();
    await expect.element(picker).toHaveTextContent("Volleyball duo");
    expect(getClientSettings()).toMatchObject({
      chatCompanionEnabled: true,
      chatCompanionPet: "volleyball",
    });
  });

  it("opens a new chat in the T3 Code fork with the pet prompt", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await using screen = await render(<CustomSettingsPanel />);
    await screen.getByRole("button", { name: "Create pet" }).click();

    await expect.poll(() => screen.router?.state.location.pathname).toBe("/new");
    const link = parseNewThreadLink(screen.router?.state.location.searchStr ?? "");
    expect(link).toMatchObject({
      ok: true,
      value: { kind: "new", repository: { host: "github.com", path: "Jessica-mak/t3code" } },
    });
    expect(link.ok && link.value.kind === "new" && link.value.prompt.text).toMatch(
      /^Make my own sidebar pet for T3 Code from the pictures I've attached\./,
    );
  });
});
