import { useGT } from "gt-react";

import { isElectron } from "../../env";
import {
  persistClientSettingsUpdate,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  PR_HAPPY_THREAD_DETAILS_ITEM,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
} from "../chat/threadDetailsItems";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function CustomSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const foldersEnabled = useClientSettings((settings) => settings.sidebarThreadFoldersEnabled);
  const companionEnabled = useClientSettings((settings) => settings.chatCompanionEnabled);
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
          description={gt`Show the pixel-art volleyball duo beside chat names in the sidebar. The animation follows each chat's status.`}
          control={
            <Switch
              aria-label={gt`Chat Companion`}
              checked={companionEnabled}
              onCheckedChange={(chatCompanionEnabled) =>
                updateClientSettings({ chatCompanionEnabled })
              }
            />
          }
        />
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
