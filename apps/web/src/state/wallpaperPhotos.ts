import { create } from "zustand";

import { randomUUID } from "../lib/utils";
import type { WallpaperFrequency } from "../themeWallpaperShuffle.logic";

export const MAX_WALLPAPER_PHOTOS = 30;
export const MAX_WALLPAPER_PHOTO_MB = 16;

export interface WallpaperPhoto {
  id: string;
  file: File;
}

const STORE = "pools";
export const EMPTY_WALLPAPER_PHOTOS: readonly WallpaperPhoto[] = [];

export const useWallpaperPhotos = create<{
  pools: ReadonlyMap<string, readonly WallpaperPhoto[]>;
}>(() => ({ pools: new Map() }));

function publishPool(themeId: string, photos: readonly WallpaperPhoto[]): void {
  useWallpaperPhotos.setState(({ pools }) => ({ pools: new Map(pools).set(themeId, photos) }));
}

async function accessPool(
  themeId: string,
  update?: (photos: readonly WallpaperPhoto[]) => readonly WallpaperPhoto[],
): Promise<readonly WallpaperPhoto[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("t3-wallpaper-shuffle", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, update ? "readwrite" : "readonly");
      const store = transaction.objectStore(STORE);
      const request = store.get(themeId);
      let photos = EMPTY_WALLPAPER_PHOTOS;
      request.onsuccess = () => {
        photos = request.result ?? EMPTY_WALLPAPER_PHOTOS;
        if (!update) return;
        photos = update(photos);
        if (photos.length > 0) store.put(photos, themeId);
        else store.delete(themeId);
      };
      transaction.oncomplete = () => resolve(photos);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

const pendingLoads = new Map<string, Promise<void>>();

export function loadWallpaperPhotos(themeId: string): Promise<void> {
  if (useWallpaperPhotos.getState().pools.has(themeId)) return Promise.resolve();
  const pending = pendingLoads.get(themeId);
  if (pending) return pending;
  const load = accessPool(themeId)
    .catch(() => EMPTY_WALLPAPER_PHOTOS)
    .then((photos) => publishPool(themeId, photos))
    .finally(() => pendingLoads.delete(themeId));
  pendingLoads.set(themeId, load);
  return load;
}

export async function addWallpaperPhotos(
  themeId: string,
  files: readonly File[],
): Promise<{ nonImage: boolean; tooLarge: boolean; full: boolean }> {
  const accepted: WallpaperPhoto[] = [];
  let nonImage = false;
  let tooLarge = false;
  for (const file of files) {
    if (!file.type.startsWith("image/") || file.size === 0) {
      nonImage = true;
    } else if (file.size > MAX_WALLPAPER_PHOTO_MB * 1024 * 1024) {
      tooLarge = true;
    } else {
      accepted.push({ id: randomUUID(), file });
    }
  }
  let full = false;
  if (accepted.length > 0) {
    await loadWallpaperPhotos(themeId);
    const photos = await accessPool(themeId, (previous) => {
      const remaining = Math.max(0, MAX_WALLPAPER_PHOTOS - previous.length);
      full = accepted.length > remaining;
      return [...previous, ...accepted.slice(0, remaining)];
    });
    publishPool(themeId, photos);
  }
  return { nonImage, tooLarge, full };
}

export async function removeWallpaperPhoto(themeId: string, id: string): Promise<void> {
  await loadWallpaperPhotos(themeId);
  const photos = await accessPool(themeId, (previous) =>
    previous.filter((photo) => photo.id !== id),
  );
  publishPool(themeId, photos);
}

export interface WallpaperPreferences {
  frequency: WallpaperFrequency;
  pick: { id: string; time: number } | null;
}

function preferencesKey(themeId: string): string {
  return `t3:wallpaper-shuffle:${themeId}`;
}

export function readWallpaperPreferences(themeId: string): WallpaperPreferences {
  try {
    const raw = window.localStorage.getItem(preferencesKey(themeId));
    const stored: Partial<WallpaperPreferences> | null = raw === null ? null : JSON.parse(raw);
    return {
      frequency:
        stored?.frequency === "hour" || stored?.frequency === "day" ? stored.frequency : "chat",
      pick:
        typeof stored?.pick?.id === "string" && Number.isFinite(stored.pick.time)
          ? stored.pick
          : null,
    };
  } catch {
    return { frequency: "chat", pick: null };
  }
}

export function writeWallpaperPreferences(
  themeId: string,
  preferences: WallpaperPreferences,
): void {
  try {
    window.localStorage.setItem(preferencesKey(themeId), JSON.stringify(preferences));
  } catch {
    return;
  }
}
