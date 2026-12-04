export type WallpaperFrequency = "chat" | "hour" | "day";

export const MAX_WALLPAPER_INTRO_MS = 10_000;

export function pickWallpaperPhoto<T extends { id: string }>(
  photos: readonly T[],
  previousId: string | undefined,
  random = Math.random,
): T | undefined {
  const choices = photos.length > 1 ? photos.filter(({ id }) => id !== previousId) : photos;
  return choices[Math.floor(random() * choices.length)];
}

export function nextWallpaperBoundary(date: Date, frequency: "hour" | "day"): number {
  if (frequency === "day") {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
  }
  const elapsed = (date.getMinutes() * 60 + date.getSeconds()) * 1_000 + date.getMilliseconds();
  return date.getTime() - elapsed + 3_600_000;
}

export function isWallpaperPickStale(
  pickedAt: number,
  now: Date,
  frequency: WallpaperFrequency,
): boolean {
  return (
    frequency !== "chat" && nextWallpaperBoundary(new Date(pickedAt), frequency) <= now.getTime()
  );
}

export function wallpaperFrameDurationMs(durationUs: number | null): number {
  return Math.max(10, (durationUs ?? 100_000) / 1_000);
}

export function wallpaperIntroDurationMs(
  frameDurationsUs: readonly (number | null)[],
  repetitions: number,
): number {
  if (frameDurationsUs.length < 2) return 0;
  const playDurationMs = frameDurationsUs.reduce<number>(
    (total, duration) => total + wallpaperFrameDurationMs(duration),
    0,
  );
  return Math.min(MAX_WALLPAPER_INTRO_MS, playDurationMs * (1 + repetitions));
}
