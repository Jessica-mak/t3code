import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import "../../index.css";

import { ensureClientSettingsHydrated, persistClientSettingsPatch } from "../../hooks/useSettings";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock";

const setWordWrap = (wordWrap: boolean) =>
  act(() => persistClientSettingsPatch({ wordWrap }, async () => {}));

it("follows a changed word wrap default while mounted", async () => {
  await ensureClientSettingsHydrated();
  await setWordWrap(false);
  await using screen = await render(
    <MarkdownCodeBlock
      code="a long line"
      language="text"
      fenceTitle={null}
      theme="light"
      isStreaming={false}
    >
      <pre>
        <code>a long line</code>
      </pre>
    </MarkdownCodeBlock>,
    { router: false }, // The code block reads no route state.
  );
  const block = () => screen.container.querySelector(".chat-markdown-codeblock");
  expect(block()?.getAttribute("data-wrap")).toBe("false");

  await setWordWrap(true);
  await expect.element(screen.getByRole("button", { name: "Disable line wrap" })).toBeVisible();
  expect(block()?.getAttribute("data-wrap")).toBe("true");
});

it("folds a long block behind Show more only when asked to", async () => {
  await ensureClientSettingsHydrated();
  const code = Array.from({ length: 60 }, (_, index) => `row ${index + 1}`).join("\n");
  const block = (foldLongCode: boolean) => (
    <MarkdownCodeBlock
      code={code}
      language="text"
      fenceTitle={null}
      theme="light"
      isStreaming={false}
      foldLongCode={foldLongCode}
    >
      <pre>
        <code>{code}</code>
      </pre>
    </MarkdownCodeBlock>
  );
  await using screen = await render(block(true), { router: false }); // The code block reads no route state.
  const showMore = screen.getByRole("button", { name: "Show more" });
  await expect.element(showMore).toBeVisible();
  const fold = document.getElementById(showMore.element().getAttribute("aria-controls") ?? "");
  const foldedHeight = fold?.getBoundingClientRect().height ?? 0;

  await showMore.click();
  await expect
    .element(screen.getByRole("button", { name: "Show less" }))
    .toHaveAttribute("aria-expanded", "true");
  expect(fold?.getBoundingClientRect().height).toBeGreaterThan(2 * foldedHeight);

  await screen.rerender(block(false));
  await expect
    .element(screen.getByRole("button", { name: /^Show (more|less)$/ }))
    .not.toBeInTheDocument();
});

it("copies a fenced command without the fence's closing newline", async () => {
  await ensureClientSettingsHydrated();
  await using screen = await render(
    <MarkdownCodeBlock
      code={"sudo pacman -S patchelf\n"}
      language="bash"
      fenceTitle={null}
      theme="light"
      isStreaming={false}
    >
      <pre>
        <code>sudo pacman -S patchelf</code>
      </pre>
    </MarkdownCodeBlock>,
    { router: false }, // The code block reads no route state.
  );
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await screen.getByRole("button", { name: "Copy code" }).click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledWith("sudo pacman -S patchelf"));
});
