import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";
import { isElectron } from "./env";
import {
  type NotificationSoundKind,
  type StoredNotificationSound,
  readNotificationSound,
  writeNotificationSound,
} from "./notificationSoundStore";

export const NOTIFICATION_ENABLED_SETTINGS = {
  failed: "failedNotificationsEnabled",
  prChecksFailed: "prChecksFailedNotificationsEnabled",
  prMerged: "prMergedNotificationsEnabled",
  prReview: "prReviewNotificationsEnabled",
  qaResults: "qaResultsNotificationsEnabled",
} as const satisfies Partial<Record<NotificationSoundKind, keyof ClientSettings>>;

export function notificationKindEnabled(kind: NotificationSoundKind, settings: ClientSettings) {
  return kind === "completion" || kind === "input" || settings[NOTIFICATION_ENABLED_SETTINGS[kind]];
}

type NotificationMode = ClientSettings["notificationMode"];
export const NOTIFICATION_MODE_LABELS = {
  off: msg({ context: "notification setting, no notifications or sound" })`Off`,
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string | Msg>;

export function hasNotificationSound(mode: NotificationMode) {
  return mode === "sound" || mode === "notifications-and-sound";
}

export function hasDesktopNotifications(mode: NotificationMode) {
  return mode === "notifications" || mode === "notifications-and-sound";
}

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

/** Windows drops toast notifications with the 73-character environment/thread tag. */
export function threadNotificationTag(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  suffix?: string,
): string {
  const key =
    suffix === undefined
      ? `${environmentId}:${threadId}`
      : `${environmentId}:${threadId}:${suffix}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

export function setNotificationBadge(count: number) {
  const bridge = window.desktopBridge;
  let image: string | null = null;
  if (count > 0 && (!bridge || bridge.getClientPlatform() === "win32")) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#e5484d";
      context.beginPath();
      context.arc(32, 32, 28, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "white";
      context.font = `600 ${count > 9 ? 30 : 40}px "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(count > 9 ? "9+" : String(count), 32, 34);
      image = canvas.toDataURL("image/png");
    }
  }
  if (!bridge) {
    if (image) {
      if (!badgeFavicon) {
        originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
        badgeFavicon = document.createElement("link");
        badgeFavicon.rel = "icon";
        badgeFavicon.type = "image/png";
        badgeFavicon.sizes.value = "64x64";
        originalFavicon?.remove();
        document.head.append(badgeFavicon);
      }
      badgeFavicon.href = image;
    } else if (badgeFavicon) {
      badgeFavicon.remove();
      badgeFavicon = undefined;
      if (originalFavicon) document.head.append(originalFavicon);
      originalFavicon = undefined;
    }
  }
  void bridge?.setNotificationBadge({ count, image }).catch(() => undefined);
}

let audioContext: AudioContext | undefined;
let defaultSoundsPreloaded = false;
const buffers = new Map<string, Promise<AudioBuffer>>();
/** When each sound's current playback ends, on the audio context's clock. */
const playingUntil = new Map<string, number>();

function decodeAudio(data: ArrayBuffer) {
  return (audioContext ?? new OfflineAudioContext(1, 1, 48_000)).decodeAudioData(data);
}

function loadNotificationBuffer(url: string): Promise<AudioBuffer> {
  let buffer = buffers.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((response) => response.arrayBuffer())
      .then(decodeAudio)
      .catch((error: unknown) => {
        buffers.delete(url);
        throw error;
      });
    buffers.set(url, buffer);
  }
  return buffer;
}

/** Called from a gesture so browsers allow later background playback. */
export function unlockNotificationAudio() {
  // Firefox's dom.webaudio.enabled=false removes AudioContext.
  if (typeof AudioContext === "undefined") return;
  // Chromium's audio process starts with the first AudioContext and stays until the app quits, so
  // desktop, which needs no gesture, waits for the first alert.
  if (!isElectron) {
    audioContext ??= new AudioContext();
    void audioContext.resume().catch(() => undefined);
  }
  if (defaultSoundsPreloaded) return;
  defaultSoundsPreloaded = true;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl]) {
    void loadNotificationBuffer(url).catch(() => undefined);
  }
}

export const MAX_NOTIFICATION_SOUND_BYTES = 2 * 1024 * 1024;
const customBuffers = new WeakMap<StoredNotificationSound, Promise<AudioBuffer>>();

function decodeCustomSound(sound: StoredNotificationSound) {
  let decoded = customBuffers.get(sound);
  if (!decoded) {
    decoded = sound.audio.arrayBuffer().then(decodeAudio);
    customBuffers.set(sound, decoded);
  }
  return decoded;
}

export async function chooseNotificationSound(kind: NotificationSoundKind, file: File) {
  if (file.size > MAX_NOTIFICATION_SOUND_BYTES) return "too-large";
  const sound = { name: file.name, audio: file };
  try {
    await decodeCustomSound(sound);
  } catch {
    return "invalid-audio";
  }
  return (await writeNotificationSound(kind, sound)) ? "saved" : "storage-failed";
}

async function resolveNotificationBuffer(kind: NotificationSoundKind) {
  const url = kind === "input" || kind === "failed" ? inputUrl : completionUrl;
  const preloaded = buffers.get(url);
  const sound = await readNotificationSound(kind);
  if (sound) {
    const decoded = await decodeCustomSound(sound).catch(() => null);
    if (decoded) return { key: kind, decoded };
  }
  return { key: url, decoded: await (preloaded ?? loadNotificationBuffer(url)) };
}

export async function playNotificationSound(
  kind: NotificationSoundKind,
  shouldPlay: () => boolean,
  preview = false,
) {
  if (typeof AudioContext === "undefined") return;
  if (!isElectron && !preview && audioContext?.state !== "running") return;
  try {
    const { key, decoded } = await resolveNotificationBuffer(kind);
    if (!shouldPlay()) return;
    const context = (audioContext ??= new AudioContext());
    if (isElectron || preview) await context.resume();
    if (!shouldPlay() || context.state !== "running") return;
    if (!preview && context.currentTime < (playingUntil.get(key) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    if (!preview) playingUntil.set(key, context.currentTime + decoded.duration);
  } catch {
    // A failed load is retried on the next alert.
  }
}

export function previewNotificationSound(kind: NotificationSoundKind) {
  unlockNotificationAudio();
  return playNotificationSound(kind, () => true, true);
}
