import type { PullRequestState } from "@t3tools/contracts/pullRequest";
import { create } from "zustand";

import { observePullRequestMerge } from "./prMergedClip.logic";

const storeName = "clips";
const clipKey = "pr-merged";
const reduceMotion = "(prefers-reduced-motion: reduce)";
const sessionStartedAt = Date.now();

export const usePrMergedClip = create<{ clip: File | null; busy: boolean }>(() => ({
  clip: null,
  busy: true,
}));

async function accessClip(file?: File | null): Promise<unknown> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("t3-custom-clips", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(storeName, file === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore(storeName);
      const request =
        file === undefined
          ? store.get(clipKey)
          : file === null
            ? store.delete(clipKey)
            : store.put(file, clipKey);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

let load: Promise<void> | undefined;
let playback: AbortController | undefined;

export function loadPrMergedClip() {
  load ??= accessClip()
    .then((value) => {
      usePrMergedClip.setState({ clip: value instanceof File ? value : null, busy: false });
    })
    .catch(() => usePrMergedClip.setState({ clip: null, busy: false }));
  return load;
}

export async function savePrMergedClip(file: File | null) {
  if (usePrMergedClip.getState().busy) return false;
  usePrMergedClip.setState({ busy: true });
  playback?.abort();
  try {
    await accessClip(file);
    usePrMergedClip.setState({ clip: file, busy: false });
    return true;
  } catch {
    usePrMergedClip.setState({ clip: null, busy: false });
    return false;
  }
}

function playVideo(video: HTMLVideoElement, file: File, signal: AbortSignal) {
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return new Promise<boolean>((resolve) => {
    video.addEventListener("ended", () => resolve(true), { signal, once: true });
    video.addEventListener("error", () => resolve(false), { signal, once: true });
    signal.addEventListener(
      "abort",
      () => {
        video.pause();
        video.removeAttribute("src");
        video.load();
        resolve(false);
      },
      { once: true },
    );
    void video.play().catch(() => resolve(false));
  });
}

async function playAnimatedImage(
  canvas: HTMLCanvasElement,
  file: File,
  signal: AbortSignal,
  show: () => void,
) {
  if (typeof ImageDecoder === "undefined" || !file.type.startsWith("image/")) return false;
  const context = canvas.getContext("2d");
  if (context === null) return false;
  const data = await file.arrayBuffer();
  if (signal.aborted) return false;
  const decoder = new ImageDecoder({ data, type: file.type, preferAnimation: true });
  const close = () => decoder.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    await decoder.tracks.ready;
    const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 0;
    if (frameCount < 2) return false;
    for (let frameIndex = 0; frameIndex < frameCount && !signal.aborted; frameIndex++) {
      const { image } = await decoder.decode({ frameIndex });
      const duration = Math.max(10, (image.duration ?? 100_000) / 1_000);
      try {
        if (signal.aborted) return false;
        if (frameIndex === 0) {
          canvas.width = image.displayWidth;
          canvas.height = image.displayHeight;
        }
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0);
        if (frameIndex === 0) show();
      } finally {
        image.close();
      }
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, duration);
        function cancel() {
          window.clearTimeout(timer);
          resolve();
        }
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    return !signal.aborted;
  } finally {
    signal.removeEventListener("abort", close);
    if (!signal.aborted) close();
  }
}

export async function playPrMergedClip(
  preview?: HTMLElement,
): Promise<"played" | "skipped" | "unplayable"> {
  if (playback !== undefined || typeof window === "undefined") return "skipped";
  const motion = window.matchMedia(reduceMotion);
  if (motion.matches) return "skipped";
  const controller = new AbortController();
  const { signal } = controller;
  playback = controller;
  const layer = document.createElement("div");
  const show = () => {
    if (preview) {
      preview.append(layer);
    } else {
      document.body.prepend(layer);
      document.documentElement.setAttribute("data-pr-merged-clip-playing", "");
    }
  };
  const cleanup = () => {
    layer.remove();
    if (!preview) document.documentElement.removeAttribute("data-pr-merged-clip-playing");
  };
  signal.addEventListener("abort", cleanup, { once: true });
  try {
    await loadPrMergedClip();
    const { clip, busy } = usePrMergedClip.getState();
    if (signal.aborted || clip === null || busy || motion.matches) return "skipped";
    motion.addEventListener("change", () => controller.abort(), { signal });
    layer.className = preview ? "pr-merged-clip-preview" : "pr-merged-clip";
    layer.setAttribute("aria-hidden", "true");
    const media = document.createElement(clip.type.startsWith("video/") ? "video" : "canvas");
    layer.append(media);
    let played: boolean;
    if (media instanceof HTMLVideoElement) {
      media.addEventListener("playing", show, { signal, once: true });
      played = await playVideo(media, clip, signal);
    } else {
      played = await playAnimatedImage(media, clip, signal, show);
    }
    if (signal.aborted) return "skipped";
    if (!played) return "unplayable";
    const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 220,
      fill: "forwards",
    });
    signal.addEventListener("abort", () => fade.cancel(), { once: true });
    await fade.finished;
    return "played";
  } catch {
    return signal.aborted ? "skipped" : "unplayable";
  } finally {
    controller.abort();
    playback = undefined;
  }
}

const observedStates = new Map<string, PullRequestState>();

export function recordPrMergedClipState(
  key: string,
  state: PullRequestState,
  mergedAt?: string | null,
) {
  const next = observePullRequestMerge(
    observedStates.get(key),
    state,
    mergedAt != null && Date.parse(mergedAt) < sessionStartedAt,
  );
  observedStates.set(key, next.state);
  if (next.play) void playPrMergedClip();
}
