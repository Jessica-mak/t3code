import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { type CSSProperties, useRef } from "react";

import { isElectron } from "../../env";
import {
  persistClientSettingsUpdate,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { useRightPanelStore } from "../../rightPanelStore";
import { playPrMergedClip, savePrMergedClip, usePrMergedClip } from "../../state/prMergedClip";
import {
  clampThemeBackgroundDim,
  MAX_THEME_BACKGROUND_DIM,
  MIN_THEME_BACKGROUND_DIM,
  previewThemeBackgroundDim,
  saveThemeBackgroundDim,
  useThemeBackgroundDim,
} from "../../themeBackgroundDim";
import {
  PR_HAPPY_THREAD_DETAILS_ITEM,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
} from "../chat/threadDetailsItems";
import {
  CHAT_COMPANION_PETS,
  CREATE_CHAT_COMPANION_PET_HREF,
  isChatCompanionPetId,
} from "../sidebar/chatCompanionPets";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { WallpaperShuffleRow } from "./WallpaperShuffleRow";

export function CustomSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const foldersEnabled = useClientSettings((settings) => settings.sidebarThreadFoldersEnabled);
  const m = useMessages();
  const navigate = useNavigate();
  const companionEnabled = useClientSettings((settings) => settings.chatCompanionEnabled);
  const companionPet = useClientSettings((settings) => settings.chatCompanionPet);
  const shownPet = isChatCompanionPetId(companionPet) ? companionPet : "volleyball";
  const prHappyEnabled = useClientSettings(
    (settings) => resolveThreadDetailsVisibility(settings).prHappy,
  );
  const charactersEnabled = useClientSettings((settings) => settings.prHealthCharactersEnabled);
  const charactersSetting = searchableSetting("pr-health-characters");
  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Sidebar`}>
        <SettingsRow
          {...searchableSetting("sidebar-thread-folders")}
          description={gt`Group chats in folders, including inside projects. Turning this off keeps your saved folders and assignments.`}
          control={
            <Switch
              aria-label={gt`Sidebar folders`}
              checked={foldersEnabled}
              onCheckedChange={(sidebarThreadFoldersEnabled) =>
                updateClientSettings({ sidebarThreadFoldersEnabled })
              }
            />
          }
        />
        <SettingsRow
          {...searchableSetting("chat-companion")}
          description={gt`Show a pixel-art pet beside chat names in the sidebar. It moves with each chat's status.`}
          control={
            <div className="w-full sm:w-40">
              <Select
                value={companionEnabled ? shownPet : "off"}
                onValueChange={(value) => {
                  if (value === "off") updateClientSettings({ chatCompanionEnabled: false });
                  else if (typeof value === "string" && isChatCompanionPetId(value))
                    updateClientSettings({ chatCompanionEnabled: true, chatCompanionPet: value });
                }}
              >
                <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Sidebar pet`}>
                  <SelectValue>
                    {companionEnabled
                      ? m(CHAT_COMPANION_PETS[shownPet].name)
                      : gt({ context: "sidebar pet hidden" })`Off`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {Object.entries(CHAT_COMPANION_PETS).map(([id, pet]) => (
                    <SelectItem key={id} value={id}>
                      {m(pet.name)}
                    </SelectItem>
                  ))}
                  <SelectItem value="off">{gt({ context: "sidebar pet hidden" })`Off`}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
        <SettingsRow
          {...searchableSetting("create-chat-companion")}
          description={gt`Open a new chat in your T3 Code project with the prompt ready. Attach your pictures and send it.`}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => void navigate({ href: CREATE_CHAT_COMPANION_PET_HREF })}
            >
              {gt`Create pet`}
            </Button>
          }
        />
      </SettingsSection>
      <BackgroundDimSection />
      <SettingsSection title={gt`Pull requests`}>
        <PrMergedClipRow />
      </SettingsSection>
      <SettingsSection title={gt`Thread details`}>
        <SettingsRow
          {...searchableSetting("pr-happy")}
          description={gt`Show CI/CD, QA, review, and deploy status for Next Verse pull requests.`}
          control={
            <Switch
              aria-label={gt`PR Health`}
              checked={prHappyEnabled}
              onCheckedChange={(checked) =>
                persistClientSettingsUpdate((settings) => ({
                  ...settings,
                  threadDetailsItems: setThreadDetailsItem(
                    settings,
                    PR_HAPPY_THREAD_DETAILS_ITEM,
                    checked,
                  ),
                })).catch(() => toastManager.add({ type: "error", title: gt`Setting not saved` }))
              }
            />
          }
        />
        <SettingsRow
          {...charactersSetting}
          description={gt`Show Mitty and Nanachi in PR Health.`}
          control={
            <Switch
              aria-label={charactersSetting.title}
              checked={charactersEnabled}
              onCheckedChange={(prHealthCharactersEnabled) =>
                updateClientSettings({ prHealthCharactersEnabled })
              }
            />
          }
        />
        {isElectron ? <DockedThreadDetailsRow /> : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function BackgroundDimSection() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const setting = searchableSetting("background-dim");
  const dim = useThemeBackgroundDim();
  const themeId = dim?.themeId;
  const sliderValue = clampThemeBackgroundDim(dim?.value ?? MIN_THEME_BACKGROUND_DIM);
  const progress =
    (sliderValue - MIN_THEME_BACKGROUND_DIM) /
    (MAX_THEME_BACKGROUND_DIM - MIN_THEME_BACKGROUND_DIM);

  return (
    <SettingsSection title={gt`Theme`}>
      <SettingsRow
        {...setting}
        description={dim ? undefined : gt`The current theme has no adjustable background.`}
        control={
          dim && (
            <div className="flex w-full items-start gap-3 sm:w-64">
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  key={dim.themeId}
                  ref={(input) => {
                    if (!input || themeId === undefined) return;
                    // React's range onChange fires during dragging. Native change fires on commit.
                    const commit = () => saveThemeBackgroundDim(themeId, input.valueAsNumber);
                    input.addEventListener("change", commit);
                    return () => input.removeEventListener("change", commit);
                  }}
                  aria-label={setting.title}
                  className="settings-slider w-full"
                  min={MIN_THEME_BACKGROUND_DIM}
                  max={MAX_THEME_BACKGROUND_DIM}
                  onInput={(event) =>
                    previewThemeBackgroundDim(dim.themeId, event.currentTarget.valueAsNumber)
                  }
                  step={0.01}
                  style={{ "--settings-slider-progress": `${progress * 100}%` } as CSSProperties}
                  type="range"
                  value={sliderValue}
                />
                <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>{gt`Brighter`}</span>
                  <span>{gt`Darker`}</span>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={dim.override === null}
                onClick={() => saveThemeBackgroundDim(dim.themeId, null)}
              >
                {gt`Reset`}
              </Button>
            </div>
          )
        }
      >
        {dim && (
          <div className="theme-background-dim-preview my-2 flex aspect-video w-full max-w-88 flex-col justify-center gap-1 overflow-hidden p-4 text-sm text-foreground">
            <p>{gt`Can you review this change?`}</p>
            <p className="text-muted-foreground">{gt`I’ll check the diff.`}</p>
          </div>
        )}
      </SettingsRow>
      <WallpaperShuffleRow />
    </SettingsSection>
  );
}

function PrMergedClipRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { clip, busy } = usePrMergedClip();
  const fileInput = useRef<HTMLInputElement>(null);
  const previewTarget = useRef<HTMLDivElement>(null);

  async function save(file: File | null) {
    if (!(await savePrMergedClip(file))) {
      toastManager.add({ type: "error", title: gt`Setting not saved` });
    }
  }

  async function preview() {
    const target = previewTarget.current;
    if (target && (await playPrMergedClip(target)) === "unplayable") {
      toastManager.add({ type: "error", title: gt`Could not play this clip` });
    }
  }

  return (
    <>
      <SettingsRow
        {...searchableSetting("pr-merged-clip")}
        description={gt`Play a local video or animated image once in the background when a tracked pull request merges.`}
        control={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept="video/*,image/gif,image/webp,image/png,image/apng,image/avif"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file !== undefined) void save(file);
              }}
            />
            {clip ? (
              <span className="max-w-36 wrap-anywhere text-xs text-muted-foreground">
                {clip.name}
              </span>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              {gt`Choose clip`}
            </Button>
            {clip ? (
              <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void preview()}>
                  {gt`Preview clip`}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(null)}>
                  {gt`Remove clip`}
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      <div ref={previewTarget} className="empty:hidden" />
    </>
  );
}

function DockedThreadDetailsRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const open = useRightPanelStore((state) => state.desktopThreadPanelOpen);
  return (
    <SettingsRow
      {...searchableSetting("docked-thread-details")}
      description={gt`Keep Thread Details visible on the right across all desktop chats.`}
      control={
        <Switch
          aria-label={gt`Docked thread details`}
          checked={open}
          onCheckedChange={(desktopThreadPanelOpen) =>
            useRightPanelStore.setState({ desktopThreadPanelOpen })
          }
        />
      }
    />
  );
}
