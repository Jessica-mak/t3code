import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useRef } from "react";

import { isElectron } from "../../env";
import {
  persistClientSettingsUpdate,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { useRightPanelStore } from "../../rightPanelStore";
import { playPrMergedClip, savePrMergedClip, usePrMergedClip } from "../../state/prMergedClip";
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
        {isElectron ? <DockedThreadDetailsRow /> : null}
      </SettingsSection>
    </SettingsPageContainer>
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
