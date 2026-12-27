/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAnimationController } from "./useAnimationController";
import { usePlaybackHandlers } from "./usePlaybackHandlers";
import * as frameValidation from "./validateAnimationFrames";
import type { AnimationFrame } from "./viewer-types";
import { useViewerPlaybackStore } from "@/shared/store/useViewerPlaybackStore";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  useViewerPlaybackStore.setState({ activeFramePlayback: null, currentFrame: 0, handlers: {} });
  vi.unstubAllGlobals();
});

it("re-adopts shared sample frames after a robot load reset before seeking", () => {
  const frames: AnimationFrame[] = [
    { timestamp: 0, joints: { shoulder: 0 } },
    { timestamp: 100, joints: { shoulder: 0.4 } },
  ];
  useViewerPlaybackStore.setState({ activeFramePlayback: { frames } });
  const setAnimationFrames = vi.fn();
  const setCurrentFrame = vi.fn();
  const setIsPlaying = vi.fn();
  const validate = vi.spyOn(frameValidation, "validateAnimationFrames");
  let handlers: ReturnType<typeof usePlaybackHandlers> | undefined;
  let controller: ReturnType<typeof useAnimationController> | undefined;
  const Harness = () => {
    controller = useAnimationController();
    handlers = usePlaybackHandlers({
      animationFrames: null,
      robot: null,
      isPlaying: false,
      setIsPlaying,
      setAnimationFrames,
      setCurrentFrame,
      animationController: controller,
    });
    return null;
  };

  act(() => root.render(<Harness />));
  act(() => handlers!.handleSetFrame(1));
  act(() => handlers!.handleSetFrame(0));

  expect(setAnimationFrames).toHaveBeenCalledWith(frames);
  expect(validate).toHaveBeenCalledTimes(1);
  expect(controller!.manualFrameTimeRef.current).toBe(0);
  expect(controller!.currentFrameIndexRef.current).toBe(0);
  expect(setCurrentFrame).toHaveBeenLastCalledWith(0);
  expect(setIsPlaying).toHaveBeenCalledWith(false);
});
