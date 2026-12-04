import {
  MAX_WALLPAPER_INTRO_MS,
  wallpaperFrameDurationMs,
  wallpaperIntroDurationMs,
} from "./themeWallpaperShuffle.logic";

export async function readWallpaperIntroDuration(blob: Blob, signal: AbortSignal): Promise<number> {
  if (typeof ImageDecoder === "undefined") return 0;
  try {
    const data = await blob.arrayBuffer();
    if (signal.aborted) return 0;

    const decoder = new ImageDecoder({ data, type: blob.type, preferAnimation: true });
    const close = () => decoder.close();
    signal.addEventListener("abort", close, { once: true });
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      if (!track || track.frameCount < 2 || signal.aborted) return 0;
      if (track.repetitionCount === Infinity) return MAX_WALLPAPER_INTRO_MS;

      const durations: (number | null)[] = [];
      let playDurationMs = 0;
      for (let frameIndex = 0; frameIndex < track.frameCount && !signal.aborted; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex });
        const duration = image.duration;
        image.close();
        durations.push(duration);
        playDurationMs += wallpaperFrameDurationMs(duration);
        if (playDurationMs * (1 + track.repetitionCount) >= MAX_WALLPAPER_INTRO_MS) {
          return MAX_WALLPAPER_INTRO_MS;
        }
      }
      return wallpaperIntroDurationMs(durations, track.repetitionCount);
    } finally {
      signal.removeEventListener("abort", close);
      if (!signal.aborted) close();
    }
  } catch {
    return 0;
  }
}
