import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

import { appAtomRegistry, subscribeAtomChanges } from "./rpc/atomRegistry";
import { assetEnvironment } from "./state/assets";
import { localEnvironmentIdAtom } from "./state/primaryEnvironment";
import { themeServerEnvironmentThemesAtom } from "./state/server";
import { environmentSession } from "./state/session";
import {
  EMPTY_WALLPAPER_PHOTOS,
  loadWallpaperPhotos,
  readWallpaperPreferences,
  useWallpaperPhotos,
  type WallpaperPhoto,
  type WallpaperPreferences,
  writeWallpaperPreferences,
} from "./state/wallpaperPhotos";
import { syncThemeBackgroundDim } from "./themeBackgroundDim";
import { getCustomThemes } from "./themePalette";
import { readWallpaperIntroDuration } from "./themeWallpaperIntro";
import {
  isWallpaperPickStale,
  nextWallpaperBoundary,
  pickWallpaperPhoto,
  type WallpaperFrequency,
} from "./themeWallpaperShuffle.logic";

const THEME_BACKGROUND_VARIABLE = "--theme-background-image";
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];
const INTRO_ASSET_WAIT_MS = 3_000;
export const STANDARD_WALLPAPER_THEME_ID = "system";

export const useWallpaperShuffle = create<{
  themeId: string | undefined;
  frequency: WallpaperFrequency;
}>(() => ({ themeId: undefined, frequency: "chat" }));

let appliedThemeId: string | undefined;
let themePaintsWallpaper = false;
let preferences: WallpaperPreferences = { frequency: "chat", pick: null };
let publishedKey: string | null = null;
let publishedImage: Blob | null = null;
let waitingForPublishedThemes = false;
let loading: AbortController | null = null;
let photo: WallpaperPhoto | undefined;
let shufflePending = false;
let introAvailable = false;
let intro: AbortController | null = null;
let introWaitTimer: ReturnType<typeof setTimeout> | undefined;
let boundaryTimer: ReturnType<typeof setTimeout> | undefined;

let objectUrl: string | null = null;
let shownImage: Blob | null = null;
let shownPhotoId: string | undefined;

function show(image: Blob | null, photoId?: string): void {
  const root = document.documentElement;
  if (photoId === undefined) delete root.dataset.wallpaperPhoto;
  else root.dataset.wallpaperPhoto = themePaintsWallpaper ? "theme" : "chat";
  if (photoId !== shownPhotoId || (photoId === undefined && image !== shownImage)) {
    const nextUrl = image === null ? null : URL.createObjectURL(image);
    if (nextUrl === null) root.style.removeProperty(THEME_BACKGROUND_VARIABLE);
    else root.style.setProperty(THEME_BACKGROUND_VARIABLE, `url("${nextUrl}")`);
    if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    objectUrl = nextUrl;
    shownImage = image;
    shownPhotoId = photoId;
  }
  syncThemeBackgroundDim(appliedThemeId, objectUrl !== null);
}

function cancelIntro(): void {
  introAvailable = false;
  clearTimeout(introWaitTimer);
  introWaitTimer = undefined;
  intro?.abort();
  intro = null;
}

function renderBackground(): void {
  if (intro !== null) return;
  if (photo === undefined) {
    if (
      appliedThemeId !== undefined &&
      typeof indexedDB !== "undefined" &&
      !useWallpaperPhotos.getState().pools.has(appliedThemeId)
    )
      return;
    show(publishedImage);
    return;
  }
  if (introAvailable && typeof ImageDecoder !== "undefined") {
    if (waitingForPublishedThemes || (publishedImage === null && loading !== null)) {
      introWaitTimer ??= setTimeout(() => {
        cancelIntro();
        renderBackground();
      }, INTRO_ASSET_WAIT_MS);
      return;
    }
    cancelIntro();
    if (publishedImage !== null) {
      const image = publishedImage;
      const controller = new AbortController();
      intro = controller;
      void readWallpaperIntroDuration(image, controller.signal).then((duration) => {
        if (controller.signal.aborted) return;
        if (duration === 0) {
          intro = null;
          renderBackground();
          return;
        }
        show(image);
        const timer = setTimeout(() => {
          intro = null;
          renderBackground();
        }, duration);
        controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      });
      return;
    }
  }
  show(photo.file, photo.id);
}

function refreshWallpaper(force = false): void {
  clearTimeout(boundaryTimer);
  boundaryTimer = undefined;
  const themeId = appliedThemeId;
  if (themeId === undefined) return;
  if (force) {
    cancelIntro();
    shufflePending = true;
  }
  const photos = useWallpaperPhotos.getState().pools.get(themeId);
  if (photos === undefined && typeof indexedDB !== "undefined") return;
  const shuffle = shufflePending;
  shufflePending = false;
  const pool = photos ?? EMPTY_WALLPAPER_PHOTOS;
  const now = new Date();
  const { frequency, pick } = preferences;
  const previousPhoto = pool.find(({ id }) => id === pick?.id);
  if (pool.length === 0) {
    photo = undefined;
    cancelIntro();
  } else if (
    shuffle ||
    previousPhoto === undefined ||
    (pick && isWallpaperPickStale(pick.time, now, frequency))
  ) {
    if (photo !== undefined) cancelIntro();
    photo = pickWallpaperPhoto(pool, pick?.id);
    if (photo !== undefined) {
      preferences = { frequency, pick: { id: photo.id, time: now.getTime() } };
      writeWallpaperPreferences(themeId, preferences);
    }
  } else {
    photo = previousPhoto;
  }
  if (pool.length > 0 && frequency !== "chat") {
    boundaryTimer = setTimeout(
      () => refreshWallpaper(),
      nextWallpaperBoundary(now, frequency) - now.getTime(),
    );
  }
  renderBackground();
}

export function setWallpaperFrequency(themeId: string, frequency: WallpaperFrequency): void {
  if (appliedThemeId !== themeId || preferences.frequency === frequency) return;
  preferences = { ...preferences, frequency };
  writeWallpaperPreferences(themeId, preferences);
  useWallpaperShuffle.setState({ frequency });
  refreshWallpaper();
}

export function shuffleWallpaperNow(themeId: string): void {
  if (appliedThemeId === themeId) refreshWallpaper(true);
}

export function shuffleWallpaperOnChatSwitch(): void {
  if (preferences.frequency === "chat") refreshWallpaper(true);
}

async function loadBackground(
  environmentId: EnvironmentId,
  themeId: string,
  signal: AbortSignal,
): Promise<Blob | null> {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "environment-theme-background", themeId } },
    }),
    { label: "theme background", reportFailure: false, refresh: true, signal },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  if (url === null) return null;
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  const image = await response.blob();
  return image.type.startsWith("image/") ? image : null;
}

export function applyThemeBackground(themeId: string | undefined, paintsWallpaper = false): void {
  if (typeof document === "undefined") return;
  const themeChanged = appliedThemeId !== themeId;
  appliedThemeId = themeId;
  themePaintsWallpaper = paintsWallpaper;
  if (themeChanged) {
    cancelIntro();
    introAvailable = themeId !== undefined;
    shufflePending = false;
    photo = undefined;
    show(null);
    preferences =
      themeId === undefined ? { frequency: "chat", pick: null } : readWallpaperPreferences(themeId);
    useWallpaperShuffle.setState({ themeId, frequency: preferences.frequency });
    if (themeId !== undefined && typeof indexedDB !== "undefined") {
      void loadWallpaperPhotos(themeId).then(() => {
        if (appliedThemeId === themeId) refreshWallpaper();
      });
    }
  }

  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  // A saved theme wins its id over a published one, so the published image is not its.
  const canPublish =
    themeId !== undefined &&
    themeId !== STANDARD_WALLPAPER_THEME_ID &&
    !getCustomThemes().some((theme) => theme.id === themeId);
  const publishedThemes = canPublish ? appAtomRegistry.get(themeServerEnvironmentThemesAtom) : [];
  waitingForPublishedThemes = paintsWallpaper && publishedThemes === null;
  const revision = publishedThemes?.find((theme) => theme.id === themeId)?.background;
  const key =
    environmentId === null || themeId === undefined || revision === undefined
      ? null
      : JSON.stringify([environmentId, themeId, revision]);
  if (key === publishedKey) {
    if (themeChanged) refreshWallpaper();
    else renderBackground();
    return;
  }
  if (intro !== null) cancelIntro();
  publishedKey = key;
  publishedImage = null;
  loading?.abort();
  loading = null;

  if (environmentId !== null && themeId !== undefined && key !== null) {
    const controller = new AbortController();
    loading = controller;
    let retries = 0;
    const failed = () => {
      if (controller.signal.aborted) return;
      if (photo !== undefined) cancelIntro();
      const delay = RETRY_DELAYS_MS[retries++];
      if (delay !== undefined) {
        // Transient HTTP failures may never produce a browser online event.
        const timer = setTimeout(load, delay);
        controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      } else {
        loading = null;
        publishedKey = null;
      }
      renderBackground();
    };
    const load = () => {
      loadBackground(environmentId, themeId, controller.signal).then((image) => {
        if (controller.signal.aborted) return;
        if (image === null) failed();
        else {
          loading = null;
          publishedImage = image;
          renderBackground();
        }
      }, failed);
    };
    load();
  }
  if (themeChanged) refreshWallpaper();
  else renderBackground();
}

export function startThemeBackground(): () => void {
  const reapply = () => applyThemeBackground(appliedThemeId, themePaintsWallpaper);
  const checkTime = () => {
    if (preferences.frequency !== "chat") refreshWallpaper();
  };
  const unsubscribeThemes = subscribeAtomChanges(themeServerEnvironmentThemesAtom, reapply);
  const unsubscribePhotos = useWallpaperPhotos.subscribe(({ pools }, previous) => {
    if (
      appliedThemeId !== undefined &&
      pools.get(appliedThemeId) !== previous.pools.get(appliedThemeId)
    )
      refreshWallpaper();
  });
  window.addEventListener("online", reapply);
  window.addEventListener("focus", checkTime);
  document.addEventListener("visibilitychange", checkTime);
  return () => {
    unsubscribeThemes();
    unsubscribePhotos();
    window.removeEventListener("online", reapply);
    window.removeEventListener("focus", checkTime);
    document.removeEventListener("visibilitychange", checkTime);
    clearTimeout(boundaryTimer);
    boundaryTimer = undefined;
    cancelIntro();
    appliedThemeId = undefined;
    useWallpaperShuffle.setState({ themeId: undefined, frequency: "chat" });
    photo = undefined;
    loading?.abort();
    loading = null;
    publishedKey = null;
    publishedImage = null;
    show(null);
  };
}
