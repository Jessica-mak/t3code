import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  addWallpaperPhotos,
  EMPTY_WALLPAPER_PHOTOS,
  MAX_WALLPAPER_PHOTO_MB,
  MAX_WALLPAPER_PHOTOS,
  removeWallpaperPhoto,
  type WallpaperPhoto,
  useWallpaperPhotos,
} from "../../state/wallpaperPhotos";
import {
  setWallpaperFrequency,
  shuffleWallpaperNow,
  useWallpaperShuffle,
} from "../../themeBackground";
import type { WallpaperFrequency } from "../../themeWallpaperShuffle.logic";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function WallpaperShuffleRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { themeId, frequency } = useWallpaperShuffle();
  const pool = useWallpaperPhotos((state) =>
    themeId === undefined ? undefined : state.pools.get(themeId),
  );
  const photos = pool ?? EMPTY_WALLPAPER_PHOTOS;
  const input = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const disabled = themeId === undefined || pool === undefined || saving;
  const frequencies = {
    chat: gt`Every chat switch`,
    hour: gt`Every hour`,
    day: gt`Every day`,
  } satisfies Record<WallpaperFrequency, string>;

  async function add(files: File[]) {
    if (themeId === undefined || files.length === 0) return;
    setSaving(true);
    try {
      const result = await addWallpaperPhotos(themeId, files);
      if (result.nonImage) toastManager.add({ type: "error", title: gt`Choose image files only.` });
      if (result.tooLarge) {
        toastManager.add({
          type: "error",
          title: gt`Each photo must be ${{ limit: MAX_WALLPAPER_PHOTO_MB }} MB or smaller.`,
        });
      }
      if (result.full) {
        toastManager.add({
          type: "error",
          title: gt`You can add up to ${{ limit: MAX_WALLPAPER_PHOTOS }} photos per theme.`,
        });
      }
    } catch {
      toastManager.add({ type: "error", title: gt`Could not save wallpaper photos.` });
    }
    setSaving(false);
  }

  async function remove(id: string) {
    if (themeId === undefined) return;
    setSaving(true);
    try {
      await removeWallpaperPhoto(themeId, id);
    } catch {
      toastManager.add({ type: "error", title: gt`Could not remove wallpaper photo.` });
    }
    setSaving(false);
  }

  return (
    <SettingsRow
      {...searchableSetting("wallpaper-shuffle")}
      description={gt`Rotate your own photos as the chat background for this theme. Photos stay on this device.`}
      control={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void add(files);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => input.current?.click()}
          >
            {gt`Add photos`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || photos.length === 0}
            onClick={() => themeId !== undefined && shuffleWallpaperNow(themeId)}
          >
            {gt`Shuffle now`}
          </Button>
          <Select
            value={frequency}
            disabled={themeId === undefined}
            onValueChange={(value) => {
              if (themeId !== undefined && value !== null) setWallpaperFrequency(themeId, value);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Wallpaper shuffle frequency`}>
              <SelectValue>{frequencies[frequency]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="chat">{frequencies.chat}</SelectItem>
              <SelectItem value="hour">{frequencies.hour}</SelectItem>
              <SelectItem value="day">{frequencies.day}</SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    >
      {photos.length > 0 && (
        <ul className="my-2 grid max-w-xl grid-cols-[repeat(auto-fill,minmax(min(100%,5.5rem),1fr))] gap-2">
          {photos.map((photo) => (
            <WallpaperThumbnail
              key={photo.id}
              photo={photo}
              disabled={disabled}
              onRemove={remove}
            />
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}

function WallpaperThumbnail({
  photo,
  disabled,
  onRemove,
}: {
  photo: WallpaperPhoto;
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  const gt = useGT();

  return (
    <li className="relative aspect-4/3 overflow-hidden rounded-md bg-muted">
      <img
        ref={(image) => {
          if (!image) return;
          const url = URL.createObjectURL(photo.file);
          image.src = url;
          return () => {
            image.removeAttribute("src");
            URL.revokeObjectURL(url);
          };
        }}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
      <div className="absolute end-1 top-1">
        <Button
          size="icon-xs"
          variant="outline"
          aria-label={gt`Remove photo ${{ name: photo.file.name }}`}
          disabled={disabled}
          onClick={() => onRemove(photo.id)}
        >
          <XIcon />
        </Button>
      </div>
    </li>
  );
}
