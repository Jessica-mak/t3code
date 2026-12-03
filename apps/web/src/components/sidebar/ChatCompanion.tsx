import { useSyncExternalStore } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { type ChatCompanionState, chatCompanionPetOf } from "./chatCompanionPets";

function isDocumentVisible() {
  return getDocumentActivity().visible;
}

export function ChatCompanion({
  state,
  animate,
}: {
  readonly state: ChatCompanionState;
  readonly animate: boolean;
}) {
  const visible = useSyncExternalStore(subscribeDocumentActivity, isDocumentVisible, () => true);
  const pet = useClientSettings((settings) => settings.chatCompanionPet);
  const pose = chatCompanionPetOf(pet).poses[state];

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
