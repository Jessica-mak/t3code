import { describe, expect, it } from "vite-plus/test";

import {
  isWallpaperPickStale,
  nextWallpaperBoundary,
  pickWallpaperPhoto,
  wallpaperIntroDurationMs,
} from "./themeWallpaperShuffle.logic";

describe("wallpaper photo selection", () => {
  const photos = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("excludes the previous photo when there is a choice", () => {
    expect(pickWallpaperPhoto(photos, "b", () => 0)).toBe(photos[0]);
    expect(pickWallpaperPhoto(photos, "b", () => 0.99)).toBe(photos[2]);
    expect(pickWallpaperPhoto(photos, "removed", () => 0.5)).toBe(photos[1]);
  });

  it("can keep a single photo and handles an empty pool", () => {
    expect(pickWallpaperPhoto(photos.slice(0, 1), "a")).toBe(photos[0]);
    expect(pickWallpaperPhoto([], "a")).toBeUndefined();
  });

  it.each([
    ["hour", new Date(2026, 0, 31, 23), new Date(2026, 1, 1)],
    ["day", new Date(2026, 0, 31), new Date(2026, 1, 1)],
    ["hour", new Date(2026, 1, 1, 12), new Date(2026, 1, 1, 13)],
  ] as const)("changes on the next local %s boundary", (frequency, start, end) => {
    const now = new Date(end.getTime() - 1);
    expect(nextWallpaperBoundary(now, frequency)).toBe(end.getTime());
    expect(isWallpaperPickStale(start.getTime(), now, frequency)).toBe(false);
    expect(isWallpaperPickStale(now.getTime(), end, frequency)).toBe(true);
    expect(isWallpaperPickStale(now.getTime(), end, "chat")).toBe(false);
  });
});

describe("wallpaper intro", () => {
  it("bypasses still images and counts the first play plus every repetition", () => {
    expect(wallpaperIntroDurationMs([70_000], 0)).toBe(0);
    expect(wallpaperIntroDurationMs([70_000, 130_000], 0)).toBe(200);
    expect(wallpaperIntroDurationMs([70_000, 130_000], 2)).toBe(600);
  });

  it("uses a fallback for missing duration and bounds long or infinite animations", () => {
    expect(wallpaperIntroDurationMs([null, 0], 0)).toBe(110);
    expect(wallpaperIntroDurationMs([6_000_000, 6_000_000], 0)).toBe(10_000);
    expect(wallpaperIntroDurationMs([70_000, 130_000], Infinity)).toBe(10_000);
  });
});
