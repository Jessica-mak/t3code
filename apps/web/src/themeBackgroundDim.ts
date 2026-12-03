import { useSyncExternalStore } from "react";

export const MIN_THEME_BACKGROUND_DIM = 0.3;
export const MAX_THEME_BACKGROUND_DIM = 0.98;
const DIM_PROPERTY = "--theme-background-dim";

interface ThemeBackgroundDim {
  themeId: string;
  defaultValue: number;
  value: number;
  override: number | null;
}

let state: ThemeBackgroundDim | null = null;
const listeners = new Set<() => void>();

export function clampThemeBackgroundDim(value: number): number {
  return Math.max(MIN_THEME_BACKGROUND_DIM, Math.min(MAX_THEME_BACKGROUND_DIM, value));
}

function parseDim(value: string | null): number | null {
  if (!value?.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseStoredThemeBackgroundDim(value: string | null): number | null {
  const dim = parseDim(value);
  return dim === null ? null : clampThemeBackgroundDim(dim);
}

export function themeBackgroundDimStorageKey(themeId: string): string {
  return `t3:theme-background-dim:${themeId}`;
}

export function applyThemeBackgroundDim(
  style: Pick<CSSStyleDeclaration, "removeProperty" | "setProperty">,
  override: number | null,
): void {
  if (override === null) style.removeProperty(DIM_PROPERTY);
  else style.setProperty(DIM_PROPERTY, String(clampThemeBackgroundDim(override)));
}

function readOverride(themeId: string): number | null {
  try {
    return parseStoredThemeBackgroundDim(
      window.localStorage.getItem(themeBackgroundDimStorageKey(themeId)),
    );
  } catch {
    return null;
  }
}

function writeOverride(themeId: string, value: number | null): void {
  try {
    const key = themeBackgroundDimStorageKey(themeId);
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(value));
  } catch {
    // The live adjustment still works when storage is unavailable.
  }
}

function publish(next: ThemeBackgroundDim | null): void {
  state = next;
  for (const listener of listeners) listener();
}

export function syncThemeBackgroundDim(themeId: string | undefined, hasWallpaper: boolean): void {
  const root = document.documentElement;
  applyThemeBackgroundDim(root.style, null);
  const defaultValue =
    themeId !== undefined && hasWallpaper
      ? parseDim(getComputedStyle(root).getPropertyValue(DIM_PROPERTY))
      : null;
  if (themeId === undefined || defaultValue === null) {
    if (state !== null) publish(null);
    return;
  }
  const previous = state?.themeId === themeId ? state : null;
  const override = previous ? previous.override : readOverride(themeId);
  const value =
    previous && previous.value !== (previous.override ?? previous.defaultValue)
      ? previous.value
      : (override ?? defaultValue);
  applyThemeBackgroundDim(root.style, override !== null || value !== defaultValue ? value : null);
  if (previous?.defaultValue !== defaultValue || previous.value !== value) {
    publish({ themeId, defaultValue, value, override });
  }
}

export function previewThemeBackgroundDim(themeId: string, value: number): void {
  if (state?.themeId !== themeId) return;
  const dim = clampThemeBackgroundDim(value);
  applyThemeBackgroundDim(document.documentElement.style, dim);
  publish({ ...state, value: dim });
}

export function saveThemeBackgroundDim(themeId: string, value: number | null): void {
  if (state?.themeId !== themeId) return;
  const override = value === null ? null : clampThemeBackgroundDim(value);
  applyThemeBackgroundDim(document.documentElement.style, override);
  writeOverride(themeId, override);
  publish({ ...state, value: override ?? state.defaultValue, override });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemeBackgroundDim(): ThemeBackgroundDim | null {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => null,
  );
}
