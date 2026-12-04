import { useGT } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import charactersAtlas from "~/assets/pr-health/characters.png";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";

import type { PrHealthMood } from "./prHappy.logic";

const WIDTH = 80;
const HEIGHT = 56;
const SCALE = 1.5;
const MINUTE = 60_000;
const ATLAS_COLUMNS = 16;
const ATLAS_ROWS = 14;

interface Clip {
  readonly id: string;
  readonly row: number;
  readonly frames: number;
  readonly duration: number;
}

interface Scene {
  readonly still: number;
  readonly loop?: Clip;
  readonly clips?: ReadonlyArray<Clip>;
  readonly onEntry?: boolean;
  readonly repeat?: boolean;
}

const TRANSFORM = { id: "transform", row: 13, frames: 16, duration: 3200 };
const COMFORT = { id: "comfort", row: 6, frames: 12, duration: 2400 };

const SCENES: Record<PrHealthMood | "stew", Scene> = {
  idle: {
    still: 0,
    repeat: true,
    clips: [
      { id: "brush", row: 8, frames: 12, duration: 2100 },
      { id: "yawn", row: 9, frames: 12, duration: 2100 },
      { id: "bubble", row: 10, frames: 12, duration: 2100 },
    ],
  },
  trouble: {
    still: 1,
    onEntry: true,
    repeat: true,
    clips: [{ id: "look", row: 12, frames: 12, duration: 2400 }],
  },
  progress: { still: 2, loop: { id: "peek", row: 1, frames: 8, duration: 1600 } },
  passed: {
    still: 3,
    onEntry: true,
    repeat: true,
    clips: [
      { id: "hug", row: 2, frames: 12, duration: 1800 },
      { id: "toss", row: 3, frames: 12, duration: 1800 },
      { id: "cheer", row: 4, frames: 12, duration: 1800 },
      { id: "look", row: 11, frames: 12, duration: 2400 },
    ],
  },
  merged: {
    still: 4,
    repeat: true,
    clips: [{ id: "dream", row: 7, frames: 12, duration: 2100 }],
  },
  stew: { still: 5, loop: { id: "stew", row: 5, frames: 8, duration: 1600 } },
};

function isDocumentVisible() {
  return getDocumentActivity().visible;
}

function spritePosition(frame: number, row: number) {
  return `translate(${-frame * WIDTH}px, ${-row * HEIGHT}px)`;
}

function animateStrip(
  sprite: HTMLImageElement,
  strip: Clip,
  iterations: number,
  holdLastFrame = false,
) {
  return sprite.animate(
    { transform: [spritePosition(0, strip.row), spritePosition(strip.frames - 1, strip.row)] },
    {
      id: strip.id,
      duration: strip.duration,
      easing: `steps(${strip.frames}, jump-none)`,
      fill: holdLastFrame ? "forwards" : "none",
      iterations,
    },
  );
}

export function PrHealthCharacters({ mood }: { readonly mood: PrHealthMood }) {
  return <CharacterStage key={mood} mood={mood} />;
}

function CharacterStage({ mood }: { readonly mood: PrHealthMood }) {
  const gt = useGT();
  const visible = useSyncExternalStore(subscribeDocumentActivity, isDocumentVisible, () => true);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [longProgress, setLongProgress] = useState(false);
  const animate = visible && !reducedMotion;
  const canReplay = animate && (mood === "idle" || mood === "passed" || mood === "trouble");
  const scene = SCENES[longProgress ? "stew" : mood];
  const spriteRef = useRef<HTMLImageElement>(null);
  const replayRef = useRef<(() => void) | null>(null);
  const previousClip = useRef<Clip | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The stew scene begins five minutes into the progress mood.
  useEffect(() => {
    if (mood !== "progress") return;
    const timer = window.setTimeout(() => setLongProgress(true), 5 * MINUTE);
    return () => window.clearTimeout(timer);
  }, [mood]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the browser animation and replay timer while motion is allowed.
  useEffect(() => {
    const sprite = spriteRef.current;
    if (!sprite || !animate) return;
    if (scene.loop) {
      const loop = animateStrip(sprite, scene.loop, Infinity);
      return () => loop.cancel();
    }
    const clips = scene.clips;
    if (!clips) return;

    let animation: Animation | undefined;
    let timer: number;
    const scheduleReplay = () => {
      timer = window.setTimeout(play, (3 + Math.random() * 3) * MINUTE);
    };
    const stopAnimation = () => {
      const current = animation;
      animation = undefined;
      current?.cancel();
    };
    const play = () => {
      window.clearTimeout(timer);
      stopAnimation();
      const choices =
        clips.length > 1 ? clips.filter((clip) => clip !== previousClip.current) : clips;
      const clip = choices[Math.floor(Math.random() * choices.length)]!;
      previousClip.current = clip;
      animation = animateStrip(sprite, clip, 1);
      if (scene.repeat) scheduleReplay();
    };

    const playTransformation = () => {
      window.clearTimeout(timer);
      stopAnimation();
      previousClip.current = TRANSFORM;
      const transformation = animateStrip(sprite, TRANSFORM, 1, true);
      animation = transformation;
      transformation.onfinish = () => {
        if (animation !== transformation) return;
        animation = animateStrip(sprite, COMFORT, 1);
        transformation.cancel();
      };
      scheduleReplay();
    };

    const replay = mood === "trouble" ? playTransformation : play;
    if (canReplay) replayRef.current = replay;
    if (scene.onEntry && previousClip.current === null) timer = window.setTimeout(replay, 0);
    else if (scene.repeat) scheduleReplay();
    return () => {
      window.clearTimeout(timer);
      stopAnimation();
      replayRef.current = null;
    };
  }, [animate, canReplay, mood, scene]);

  const replayLabel = {
    idle: gt`Play a PR Health character animation`,
    passed: gt`Replay PR Health celebration`,
    trouble: gt`Replay the transformation`,
    progress: null,
    merged: null,
  }[mood];
  const label = (canReplay && replayLabel) || gt`PR Health characters`;

  return (
    <button
      type="button"
      data-pr-health-characters={mood}
      aria-label={label}
      disabled={!canReplay}
      onClick={() => replayRef.current?.()}
      className="relative shrink-0 overflow-hidden rounded-sm enabled:cursor-pointer focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
      style={{ width: WIDTH * SCALE, height: HEIGHT * SCALE }}
    >
      <img
        ref={spriteRef}
        src={charactersAtlas}
        aria-hidden="true"
        alt=""
        width={WIDTH * ATLAS_COLUMNS}
        height={HEIGHT * ATLAS_ROWS}
        className="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left [image-rendering:pixelated]"
        style={{ scale: SCALE, transform: spritePosition(scene.still, 0) }}
      />
    </button>
  );
}
