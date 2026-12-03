import { msg } from "gt-react";

import volleyballDoneMotion from "../../assets/chat-companion/volleyball/done-motion.png";
import volleyballDone from "../../assets/chat-companion/volleyball/done.png";
import volleyballWaitingMotion from "../../assets/chat-companion/volleyball/waiting-motion.png";
import volleyballWaiting from "../../assets/chat-companion/volleyball/waiting.png";
import volleyballWorkingMotion from "../../assets/chat-companion/volleyball/working-motion.png";
import volleyballWorking from "../../assets/chat-companion/volleyball/working.png";

interface ChatCompanionPose {
  /** A looping animated PNG, shown while the chat's status is live. */
  readonly motion: string;
  readonly still: string;
}

/** Each pose is 112×88 with a transparent background. */
export const CHAT_COMPANION_PETS = {
  volleyball: {
    name: msg("Volleyball duo"),
    poses: {
      working: { motion: volleyballWorkingMotion, still: volleyballWorking },
      waiting: { motion: volleyballWaitingMotion, still: volleyballWaiting },
      done: { motion: volleyballDoneMotion, still: volleyballDone },
    },
  },
} satisfies Record<
  string,
  {
    readonly name: string;
    readonly poses: Record<"working" | "waiting" | "done", ChatCompanionPose>;
  }
>;

export type ChatCompanionPetId = keyof typeof CHAT_COMPANION_PETS;
export type ChatCompanionState = keyof (typeof CHAT_COMPANION_PETS)[ChatCompanionPetId]["poses"];

export function isChatCompanionPetId(id: string): id is ChatCompanionPetId {
  return Object.hasOwn(CHAT_COMPANION_PETS, id);
}

/** A saved pet that is no longer bundled falls back to the first one. */
export function chatCompanionPetOf(id: string) {
  return CHAT_COMPANION_PETS[isChatCompanionPetId(id) ? id : "volleyball"];
}

const CREATE_PET_PROMPT = `Make my own sidebar pet for T3 Code from the pictures I've attached.

- Draw it as original pixel art with three poses: working, waiting and done. Keep the look of my pictures, but don't copy well-known characters.
- Give each pose a still PNG and a looping animated PNG, 112×88 with a transparent background. Put them in apps/web/src/assets/chat-companion/<pet-id>/, named like the volleyball/ files.
- Add the pet to CHAT_COMPANION_PETS in apps/web/src/components/sidebar/chatCompanionPets.ts so I can pick it in Settings → Custom → Sidebar pet. If I haven't named it, ask me.
- Show me the poses before you commit. Then run vp run check:changed origin/custom, push to origin custom, and build my T3 Code Custom app with vp run dist:desktop:dmg:arm64.`;

/** Opens a new chat in Jessica's T3 Code fork with the prompt in the composer. */
export const CREATE_CHAT_COMPANION_PET_HREF = `/new?${new URLSearchParams({
  repo: "Jessica-mak/t3code",
  prompt: CREATE_PET_PROMPT,
})}`;
