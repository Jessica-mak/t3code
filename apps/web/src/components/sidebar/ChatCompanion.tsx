import { useSyncExternalStore } from "react";

import doneMotion from "../../assets/chat-companion/done-motion.png";
import doneStill from "../../assets/chat-companion/done.png";
import waitingMotion from "../../assets/chat-companion/waiting-motion.png";
import waitingStill from "../../assets/chat-companion/waiting.png";
import workingMotion from "../../assets/chat-companion/working-motion.png";
import workingStill from "../../assets/chat-companion/working.png";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";

const poses = {
  working: { motion: workingMotion, still: workingStill },
  waiting: { motion: waitingMotion, still: waitingStill },
  done: { motion: doneMotion, still: doneStill },
};

function isDocumentVisible() {
  return getDocumentActivity().visible;
}

export function ChatCompanion({
  state,
  animate,
}: {
  readonly state: keyof typeof poses;
  readonly animate: boolean;
}) {
  const visible = useSyncExternalStore(subscribeDocumentActivity, isDocumentVisible, () => true);
  const pose = poses[state];

  return (
    <picture aria-hidden className="shrink-0" data-chat-companion={state}>
      <source media="(prefers-reduced-motion: reduce)" srcSet={pose.still} />
      <img
        alt=""
        className="h-4 w-6 object-contain [image-rendering:pixelated]"
        width={112}
        height={88}
        src={animate && visible ? pose.motion : pose.still}
      />
    </picture>
  );
}
