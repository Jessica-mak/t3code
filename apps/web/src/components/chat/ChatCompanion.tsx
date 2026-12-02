import { msg, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import doneMotion from "../../assets/chat-companion/done-motion.png";
import doneStill from "../../assets/chat-companion/done.png";
import waitingMotion from "../../assets/chat-companion/waiting-motion.png";
import waitingStill from "../../assets/chat-companion/waiting.png";
import workingMotion from "../../assets/chat-companion/working-motion.png";
import workingStill from "../../assets/chat-companion/working.png";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";

const poses = {
  working: { motion: workingMotion, still: workingStill, label: msg("Working") },
  waiting: { motion: waitingMotion, still: waitingStill, label: msg("Waiting") },
  done: { motion: doneMotion, still: doneStill, label: msg("Done", { $context: "chat status" }) },
};

export type ChatCompanionState = keyof typeof poses;

function isDocumentVisible() {
  return getDocumentActivity().visible;
}

export function ChatCompanion({ state }: { readonly state: ChatCompanionState }) {
  const m = useMessages();
  const visible = useSyncExternalStore(subscribeDocumentActivity, isDocumentVisible, () => true);
  const pose = poses[state];

  return (
    <span
      className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground sm:gap-1.5"
      data-chat-companion={state}
    >
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet={pose.still} />
        <img
          alt=""
          className="h-9 w-12 object-contain [image-rendering:pixelated] sm:w-14"
          width={112}
          height={88}
          src={visible ? pose.motion : pose.still}
        />
      </picture>
      <span className="max-sm:sr-only">{m(pose.label)}</span>
    </span>
  );
}
