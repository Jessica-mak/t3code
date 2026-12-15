import { Suspense } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";

import { ensureClientSettingsHydrated } from "../../hooks/useSettings";
import { MarkdownCodeBlock, SuspenseShikiCodeBlock } from "./MarkdownCodeBlock";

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

it("keeps line breaks and completed lines' DOM while streaming", async () => {
  const block = (code: string) => (
    <Suspense>
      <SuspenseShikiCodeBlock
        // oxlint-disable-next-line shadcn/no-unknown-classes -- the Markdown fence class that names the language
        className="language-ts"
        code={code}
        themeName="pierre-light"
        isStreaming
      />
    </Suspense>
  );
  await using screen = await render(block("const a = 1;\nconst b = 2;"), { router: false });
  const code = () => screen.container.querySelector(".chat-markdown-shiki code");
  await vi.waitFor(() => expect(code()?.textContent).toBe("const a = 1;\nconst b = 2;"));
  const firstLine = code()?.querySelector(".line");

  await screen.rerender(block("const a = 1;\nconst b = 2;\nconst c = 3;"));
  expect(code()?.textContent).toBe("const a = 1;\nconst b = 2;\nconst c = 3;");
  expect(code()?.querySelector(".line")).toBe(firstLine);
});
