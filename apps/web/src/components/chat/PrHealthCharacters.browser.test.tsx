import { expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

import "~/index.css";

import { act, fakeTimers, render } from "../../../test/render";
import { PrHealthCharacters } from "./PrHealthCharacters";

it("shows a still or movement for each mood and replays a different celebration on click", async () => {
  await using screen = await render(<PrHealthCharacters mood="idle" />);
  const stage = () => screen.container.querySelector("button")!;
  const sprite = () => stage().querySelector("img")!;
  const animation = () => sprite().getAnimations()[0];

  await sprite().decode();
  expect(stage().getBoundingClientRect()).toMatchObject({ width: 120, height: 84 });
  expect(getComputedStyle(sprite()).imageRendering).toBe("pixelated");
  expect(stage().dataset.prHealthCharacters).toBe("idle");
  expect(sprite().style.transform).toBe("translate(0px, 0px)");
  expect(animation()).toBeUndefined();

  await screen.rerender(<PrHealthCharacters mood="trouble" />);
  expect(stage().dataset.prHealthCharacters).toBe("trouble");
  expect(sprite().style.transform).toBe("translate(-80px, 0px)");

  await screen.rerender(<PrHealthCharacters mood="progress" />);
  expect(stage().dataset.prHealthCharacters).toBe("progress");
  expect(animation()?.id).toBe("peek");
  expect(animation()?.effect?.getTiming().iterations).toBe(Infinity);

  await screen.rerender(<PrHealthCharacters mood="passed" />);
  expect(stage().dataset.prHealthCharacters).toBe("passed");
  await vi.waitFor(() => expect(animation()?.id).toMatch(/^(hug|toss|cheer|look)$/));
  const first = animation()!;
  expect(first.effect?.getTiming().iterations).toBe(1);
  first.finish();
  expect(animation()).toBeUndefined();
  expect(sprite().style.transform).toBe("translate(-240px, 0px)");

  await screen.getByRole("button", { name: "Replay PR Health celebration" }).click();
  const replay = animation()!;
  expect(replay.id).toMatch(/^(hug|toss|cheer|look)$/);
  expect(replay.id).not.toBe(first.id);
});

it("uses stills with reduced motion, including for passed and trouble", async () => {
  const session = cdp();
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    await using screen = await render(<PrHealthCharacters mood="progress" />);
    const sprite = () => screen.container.querySelector("img")!;
    expect(sprite().style.transform).toBe("translate(-160px, 0px)");
    expect(sprite().getAnimations()).toHaveLength(0);

    await screen.rerender(<PrHealthCharacters mood="passed" />);
    await expect
      .element(screen.getByRole("button", { name: "PR Health characters" }))
      .toBeDisabled();
    expect(sprite().style.transform).toBe("translate(-240px, 0px)");
    expect(sprite().getAnimations()).toHaveLength(0);

    await screen.rerender(<PrHealthCharacters mood="trouble" />);
    const stage = screen.getByRole("button", { name: "PR Health characters" });
    await expect.element(stage).toBeDisabled();
    expect(sprite().getAnimations()).toHaveLength(0);
    expect(
      stage.element().getBoundingClientRect().left - sprite().getBoundingClientRect().left,
    ).toBe(120);
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("uses stills while hidden and schedules a fresh celebration when visible again", async () => {
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await using screen = await render(null);
  using _timers = fakeTimers();
  using _random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const animations = () => screen.container.querySelector("img")!.getAnimations();

  await screen.rerender(<PrHealthCharacters mood="progress" />);
  expect(animations()[0]?.id).toBe("peek");
  await act(() => {
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(animations()).toHaveLength(0);

  await screen.rerender(<PrHealthCharacters mood="passed" />);
  await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
  expect(animations()).toHaveLength(0);

  await act(() => {
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  const first = animations()[0]!;
  first.finish();

  await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
  expect(animations()).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(90_000));
  expect(animations()[0]?.id).toMatch(/^(hug|toss|cheer|look)$/);
  expect(animations()[0]?.id).not.toBe(first.id);
});

it("switches to stew after five minutes of progress, even while hidden", async () => {
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await using screen = await render(null);
  using _timers = fakeTimers();
  const sprite = () => screen.container.querySelector("img")!;

  await screen.rerender(<PrHealthCharacters mood="progress" />);
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 - 1));
  expect(sprite().getAnimations()[0]?.id).toBe("peek");
  await act(() => {
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(sprite().style.transform).toBe("translate(-400px, 0px)");
  expect(sprite().getAnimations()).toHaveLength(0);

  await act(() => {
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const loop = sprite().getAnimations()[0];
  expect(loop?.id).toBe("stew");
  expect(loop?.effect?.getTiming().iterations).toBe(Infinity);

  await screen.rerender(<PrHealthCharacters mood="idle" />);
  await screen.rerender(<PrHealthCharacters mood="progress" />);
  expect(sprite().getAnimations()[0]?.id).toBe("peek");
});

it("replays idle clips without repeating and plays the merged dream on entry, on click and on a timer", async () => {
  await using screen = await render(null);
  using _timers = fakeTimers();
  using _random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const sprite = () => screen.container.querySelector("img")!;
  const animation = () => sprite().getAnimations()[0];

  await screen.rerender(<PrHealthCharacters mood="idle" />);
  expect(animation()).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(4.5 * 60_000));
  const first = animation()!;
  expect(first.id).toMatch(/^(brush|yawn|bubble)$/);
  expect(first.effect?.getTiming().iterations).toBe(1);

  await act(() => {
    (
      screen
        .getByRole("button", { name: "Play a PR Health character animation" })
        .element() as HTMLButtonElement
    ).click();
  });
  expect(animation()?.id).toMatch(/^(brush|yawn|bubble)$/);
  expect(animation()?.id).not.toBe(first.id);

  await screen.rerender(<PrHealthCharacters mood="merged" />);
  expect(sprite().style.transform).toBe("translate(-320px, 0px)");
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(animation()?.id).toBe("dream");
  expect(animation()?.effect?.getTiming().iterations).toBe(1);
  animation()?.finish();
  expect(animation()).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(4.5 * 60_000));
  expect(animation()?.id).toBe("dream");
  animation()?.finish();
  await act(() => {
    (
      screen
        .getByRole("button", { name: "Replay the merged PR dream" })
        .element() as HTMLButtonElement
    ).click();
  });
  expect(animation()?.id).toBe("dream");
});

it("plays transform once on trouble entry and replay, resting until the periodic look", async () => {
  await using screen = await render(null);
  using _timers = fakeTimers();
  using random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const sprite = () => screen.container.querySelector("img")!;
  const animation = () => sprite().getAnimations()[0];
  const finishTransform = () => {
    const transformation = animation();
    expect(transformation?.id).toBe("transform");
    expect(transformation?.effect?.getTiming()).toMatchObject({
      duration: 5500,
      iterations: 1,
    });
    transformation?.finish();
    expect(animation()).toBeUndefined();
    expect(getComputedStyle(sprite()).transform).toBe("matrix(1, 0, 0, 1, -80, 0)");
  };

  await screen.rerender(<PrHealthCharacters mood="progress" />);
  await screen.rerender(<PrHealthCharacters mood="trouble" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const transform = animation()!;
  expect((transform.effect as KeyframeEffect).getKeyframes()).toHaveLength(34);
  transform.currentTime = (16.5 / 33) * 5500;
  expect(getComputedStyle(sprite()).transform).toBe("matrix(1, 0, 0, 1, -1280, -336)");
  transform.currentTime = (17.5 / 33) * 5500;
  expect(getComputedStyle(sprite()).transform).toBe("matrix(1, 0, 0, 1, 0, -728)");
  finishTransform();

  const replay = screen.getByRole("button", { name: "Replay the transformation" });
  await act(() => (replay.element() as HTMLButtonElement).click());
  finishTransform();

  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(animation()).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(3.5 * 60_000));
  expect(animation()?.id).toBe("look");
  expect(animation()?.effect?.getTiming().iterations).toBe(1);
  animation()?.finish();
  await act(() => vi.advanceTimersByTimeAsync(4.5 * 60_000));
  expect(animation()?.id).toBe("look");

  random.mockReturnValue(0.99);
  await screen.rerender(<PrHealthCharacters mood="passed" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(animation()?.id).toBe("look");
});
