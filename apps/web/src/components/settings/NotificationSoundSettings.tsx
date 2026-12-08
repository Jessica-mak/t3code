import { msg, useGT, useMessages } from "gt-react";
import { useEffect, useId, useRef, useState } from "react";

import {
  readNotificationSound,
  type NotificationSoundKind,
  writeNotificationSound,
} from "../../notificationSoundStore";
import {
  chooseNotificationSound,
  NOTIFICATION_ENABLED_SETTINGS,
  previewNotificationSound,
} from "../../threadNotifications";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const soundLabels = {
  completion: msg("Thread completion"),
  input: msg("Input or approval needed"),
  failed: msg("Thread errors and usage limits"),
  prChecksFailed: msg("Failed pull request checks"),
  prMerged: msg("Merged pull requests"),
  prReview: msg("Pull request reviews"),
  qaResults: msg("QA results"),
} satisfies Record<NotificationSoundKind, string>;

const soundKinds = Object.keys(soundLabels) as NotificationSoundKind[];
const soundErrors = {
  "too-large": msg("Choose an audio file of 2 MB or less."),
  "invalid-audio": msg("This audio file could not be played. Choose another file."),
  "storage-failed": msg("Sound settings could not be saved on this device."),
};

export function NotificationSoundSettings() {
  return soundKinds.map((kind) => <NotificationSoundRow key={kind} kind={kind} />);
}

function NotificationSoundRow({ kind }: { kind: NotificationSoundKind }) {
  const gt = useGT();
  const m = useMessages();
  const label = m(soundLabels[kind]);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<keyof typeof soundErrors | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const enabledKey =
    kind === "completion" || kind === "input" ? null : NOTIFICATION_ENABLED_SETTINGS[kind];
  const enabled = useScopedSettings((settings) => enabledKey === null || settings[enabledKey]);
  const updateSettings = useUpdateScopedSettings();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load the file name from IndexedDB.
  useEffect(() => {
    let live = true;
    void readNotificationSound(kind).then((sound) => {
      if (!live) return;
      setName(sound?.name ?? null);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [kind]);

  async function choose(file: File) {
    setBusy(true);
    const result = await chooseNotificationSound(kind, file);
    if (result === "saved") setName(file.name);
    if (result === "storage-failed") setName(null);
    setError(result === "saved" ? null : result);
    setBusy(false);
  }

  async function reset() {
    setBusy(true);
    const saved = await writeNotificationSound(kind, null);
    setName(null);
    setError(saved ? null : "storage-failed");
    setBusy(false);
  }

  return (
    <SettingsRow
      title={<span id={id}>{label}</span>}
      devicePreference
      description={
        <>
          <span className="break-all">{name ?? gt`Default sound`}</span>
          {error && (
            <span role="alert" className="block text-destructive-foreground">
              {m(soundErrors[error])}
            </span>
          )}
        </>
      }
      control={
        <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept="audio/*"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void choose(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!loaded || busy}
            onClick={() => input.current?.click()}
          >
            {gt`Choose sound…`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!loaded || busy}
            onClick={() => void previewNotificationSound(kind)}
          >
            {gt({ context: "preview a notification sound" })`Play`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={name === null || busy}
            onClick={() => void reset()}
          >
            {gt`Reset to default`}
          </Button>
          {enabledKey && (
            <Switch
              checked={enabled}
              aria-labelledby={id}
              onCheckedChange={(checked) => updateSettings({ [enabledKey]: checked })}
            />
          )}
        </div>
      }
    />
  );
}
