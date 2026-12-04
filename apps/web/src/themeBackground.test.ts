import { EnvironmentId } from "@t3tools/contracts";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { describe, expect, it, vi } from "vite-plus/test";

const query = vi.hoisted(() => vi.fn());
vi.mock(
  import("@t3tools/client-runtime/state/runtime"),
  () =>
    ({
      executeAtomQuery: query,
    }) as never,
);
vi.mock(import("./state/primaryEnvironment"), async () => {
  const { Atom } = await import("effect/reactivity");
  return { localEnvironmentIdAtom: Atom.make(EnvironmentId.make("host")) } as never;
});
vi.mock(import("./state/server"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    themeServerEnvironmentThemesAtom: Atom.make([{ id: "nightfall", background: "revision-1" }]),
  } as never;
});
vi.mock(import("./state/session"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family(() =>
        Atom.make({ _tag: "Some", value: { httpBaseUrl: "https://example.com/" } }),
      ),
    },
  } as never;
});
vi.mock(
  import("./state/assets"),
  () =>
    ({
      assetEnvironment: { createUrl: vi.fn() },
    }) as never,
);

import { useWallpaperPhotos, type WallpaperPhoto } from "./state/wallpaperPhotos";
import {
  applyThemeBackground,
  shuffleWallpaperOnChatSwitch,
  startThemeBackground,
} from "./themeBackground";
import {
  applyThemeColorPreview,
  CUSTOM_THEMES_STORAGE_KEY,
  getThemeDefinition,
  invalidateCustomThemes,
  THEME_PREVIEW_ID,
} from "./themePalette";

const BACKGROUND = "--theme-background-image";
const DIM = "--theme-background-dim";
const image = new Blob(["image"], { type: "image/png" });
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const loaded = async () => ({ ok: true, blob: async () => image });

function setup(storage: Record<string, string> = {}, defaultDim = "") {
  vi.useFakeTimers();
  const properties = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => {
        storage[key] = value;
      },
    },
  });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: (name: string) => properties.get(name) ?? (name === DIM ? defaultDim : ""),
  }));
  invalidateCustomThemes();
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), {
      documentElement: {
        dataset: { themeId: "nightfall" },
        classList: { toggle: () => false },
        style: {
          setProperty: (name: string, value: string) => properties.set(name, value),
          removeProperty: (name: string) => properties.delete(name),
        },
      },
    }),
  );
  query.mockResolvedValue({ _tag: "Success", value: { relativeUrl: "/background.png" } });
  const fetchBackground = vi.fn<() => Promise<unknown>>(offline);
  vi.stubGlobal("fetch", fetchBackground);
  const stop = startThemeBackground();
  return {
    properties,
    browser,
    fetchBackground,
    stop,
    [Symbol.dispose]() {
      stop();
      useWallpaperPhotos.setState({ pools: new Map() });
      vi.unstubAllGlobals();
      invalidateCustomThemes();
      vi.useRealTimers();
    },
  };
}

describe("theme backgrounds", () => {
  it.each(["0.9", ""])(
    "restores a dim override only with a theme default of %j",
    async (defaultDim) => {
      using t = setup({ "t3:theme-background-dim:nightfall": "0.7" }, defaultDim);
      t.fetchBackground.mockImplementation(loaded);
      applyThemeBackground("nightfall");
      expect(t.properties.has(DIM)).toBe(false);

      await vi.advanceTimersByTimeAsync(0);
      expect(t.properties.get(DIM)).toBe(defaultDim ? "0.7" : undefined);
      applyThemeBackground(undefined);
      expect(t.properties.has(DIM)).toBe(false);
    },
  );

  it("retries a failed download after 1, 2, 4 and 8 seconds", async () => {
    using t = setup();
    t.fetchBackground
      .mockImplementationOnce(async () => new Response(null, { status: 503 }))
      .mockImplementationOnce(offline)
      .mockImplementationOnce(offline)
      .mockImplementationOnce(offline)
      .mockImplementation(loaded);

    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    for (const [delay, attempts] of [
      [1_000, 1],
      [2_000, 2],
      [4_000, 3],
      [8_000, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(t.fetchBackground).toHaveBeenCalledTimes(attempts);
      expect(t.properties.has(BACKGROUND)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(t.fetchBackground).toHaveBeenCalledTimes(5);
    expect(t.properties.get(BACKGROUND)).toMatch(/^url\("blob:/);
  });

  it("loads the background once when the browser comes back online after retries stop", async () => {
    using t = setup();
    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.fetchBackground).toHaveBeenCalledTimes(5);
    expect(t.properties.has(BACKGROUND)).toBe(false);

    t.fetchBackground.mockImplementation(loaded);
    t.browser.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.get(BACKGROUND)).toMatch(/^url\("blob:/);

    t.browser.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.fetchBackground).toHaveBeenCalledTimes(6);
  });

  it("keeps the shown background under a draft preview when the browser comes back online", async () => {
    using t = setup();
    t.fetchBackground.mockImplementation(loaded);
    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    const shown = t.properties.get(BACKGROUND);
    expect(shown).toMatch(/^url\("blob:/);

    document.documentElement.dataset.themeId = THEME_PREVIEW_ID;
    t.browser.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.get(BACKGROUND)).toBe(shown);
  });

  it("shows no background under a draft of a theme without one", async () => {
    using t = setup();
    t.fetchBackground.mockImplementation(loaded);
    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.get(BACKGROUND)).toMatch(/^url\("blob:/);

    const [plain] = BUILT_IN_THEMES;
    applyThemeColorPreview(plain!.colors, plain!.appearance, plain!.syntax);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.has(BACKGROUND)).toBe(false);
  });

  it.each(["theme change", "disposal"])("stops retrying after %s", async (reason) => {
    using t = setup();
    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    if (reason === "theme change") applyThemeBackground(undefined);
    else t.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.fetchBackground).toHaveBeenCalledTimes(1);
  });

  it("shows no published background when a saved theme shares its id", async () => {
    using t = setup({
      [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([
        {
          id: "nightfall",
          label: "Nightfall",
          appearance: "dark",
          colors: { canvas: "#162327", accent: "#cc3344" },
        },
      ]),
    });
    t.fetchBackground.mockImplementation(loaded);
    expect(getThemeDefinition("nightfall")?.colors.accent).toBeDefined();
    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetchBackground).not.toHaveBeenCalled();
    expect(t.properties.has(BACKGROUND)).toBe(false);
  });
});

function setPhotoPool(themeId: string, photos: readonly WallpaperPhoto[]) {
  useWallpaperPhotos.setState(({ pools }) => ({ pools: new Map(pools).set(themeId, photos) }));
}

const firstPhoto = { id: "first", file: new File(["first"], "first.png", { type: "image/png" }) };
const secondPhoto = {
  id: "second",
  file: new File(["second"], "second.png", { type: "image/png" }),
};

describe("wallpaper shuffle", () => {
  it("shows a local photo without a published background and keeps its dim override", () => {
    using t = setup({ "t3:theme-background-dim:local": "0.73" }, "0.85");
    using createUrl = vi.spyOn(URL, "createObjectURL");
    using revokeUrl = vi.spyOn(URL, "revokeObjectURL");
    setPhotoPool("local", [firstPhoto]);
    applyThemeBackground("local");
    const firstUrl = createUrl.mock.results.at(-1)?.value;
    expect(t.properties.get(BACKGROUND)).toBe(`url("${firstUrl}")`);
    expect(t.properties.get(DIM)).toBe("0.73");
    expect(t.fetchBackground).not.toHaveBeenCalled();

    setPhotoPool("local", [firstPhoto, secondPhoto]);
    expect(revokeUrl).not.toHaveBeenCalled();
    shuffleWallpaperOnChatSwitch();
    expect(createUrl).toHaveBeenLastCalledWith(secondPhoto.file);
    expect(revokeUrl).toHaveBeenCalledWith(firstUrl);

    setPhotoPool("local", []);
    expect(t.properties.has(BACKGROUND)).toBe(false);
    expect(t.properties.has(DIM)).toBe(false);
  });

  it.each([false, true])(
    "uses the photo after the intro or an intervening chat switch (%s)",
    async (switchChat) => {
      using t = setup({
        "t3:wallpaper-shuffle:nightfall": JSON.stringify({
          frequency: "chat",
          pick: { id: "first", time: 0 },
        }),
      });
      using createUrl = vi.spyOn(URL, "createObjectURL");
      vi.stubGlobal(
        "ImageDecoder",
        class {
          tracks = {
            ready: Promise.resolve(),
            selectedTrack: { frameCount: 2, repetitionCount: 0 },
          };
          async decode() {
            return { image: { duration: 100_000, close() {} } };
          }
          close() {}
        },
      );
      t.fetchBackground.mockImplementation(loaded);
      setPhotoPool("nightfall", [firstPhoto, secondPhoto]);
      applyThemeBackground("nightfall");
      await vi.advanceTimersByTimeAsync(0);
      expect(createUrl).toHaveBeenLastCalledWith(image);

      if (switchChat) shuffleWallpaperOnChatSwitch();
      else await vi.advanceTimersByTimeAsync(200);
      expect(createUrl).toHaveBeenLastCalledWith(switchChat ? secondPhoto.file : firstPhoto.file);

      const count = createUrl.mock.calls.length;
      await vi.advanceTimersByTimeAsync(200);
      expect(createUrl).toHaveBeenCalledTimes(count);
      setPhotoPool("nightfall", []);
      expect(createUrl).toHaveBeenLastCalledWith(image);
      expect(t.fetchBackground).toHaveBeenCalledTimes(1);
    },
  );

  it("shows the local photo if the intro asset stalls and keeps it when the download arrives", async () => {
    using t = setup();
    using createUrl = vi.spyOn(URL, "createObjectURL");
    const decoder = vi.fn();
    vi.stubGlobal("ImageDecoder", decoder);
    const download = Promise.withResolvers<Awaited<ReturnType<typeof loaded>>>();
    t.fetchBackground.mockReturnValue(download.promise);
    setPhotoPool("nightfall", [firstPhoto]);

    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(createUrl).toHaveBeenLastCalledWith(firstPhoto.file);

    download.resolve(await loaded());
    await vi.advanceTimersByTimeAsync(0);
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(decoder).not.toHaveBeenCalled();
  });

  it("keeps a stored photo within its hour and changes it at the next boundary", async () => {
    const beforeBoundary = new Date(2026, 1, 1, 12, 59, 59);
    const storage = {
      "t3:wallpaper-shuffle:local": JSON.stringify({
        frequency: "hour",
        pick: { id: "first", time: beforeBoundary.getTime() },
      }),
    };
    using _t = setup(storage);
    using createUrl = vi.spyOn(URL, "createObjectURL");
    vi.setSystemTime(beforeBoundary);
    setPhotoPool("local", [firstPhoto, secondPhoto]);
    applyThemeBackground("local");
    expect(createUrl).toHaveBeenLastCalledWith(firstPhoto.file);
    expect(vi.getTimerCount()).toBe(1);

    shuffleWallpaperOnChatSwitch();
    await vi.advanceTimersByTimeAsync(999);
    expect(createUrl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(createUrl).toHaveBeenLastCalledWith(secondPhoto.file);
    expect(JSON.parse(storage["t3:wallpaper-shuffle:local"]).pick.id).toBe("second");
    expect(vi.getTimerCount()).toBe(1);
  });
});
