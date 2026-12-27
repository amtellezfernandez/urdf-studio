/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MotionDock } from "./MotionDock";
import { createMotionEngine } from "./useWaypointRecorder";
import { useJointStore } from "@/shared/store/useJointStore";
import { useViewerPlaybackStore } from "@/shared/store/useViewerPlaybackStore";
import type { AnimationFrame } from "@/features/viewer/viewer-types";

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

it("steps through fractional-millisecond playback frames in both directions", () => {
  const frames: AnimationFrame[] = [
    { timestamp: 0, joints: { shoulder: 0 } },
    { timestamp: 16.666, joints: { shoulder: 0.1 } },
    { timestamp: 33.333, joints: { shoulder: 0.2 } },
  ];
  const selected: number[] = [];
  useViewerPlaybackStore.setState({
    activeFramePlayback: { frames },
    currentFrame: 0,
    handlers: {
      setFrame: index => {
        selected.push(index);
        useViewerPlaybackStore.setState({ currentFrame: index });
      },
    },
  });
  const engine = createMotionEngine(useJointStore, `motion-dock-fraction-${crypto.randomUUID()}`);
  const context = { engine, motionJoints: [{ name: "shoulder", path: "shoulder" }] };
  act(() => root.render(<MotionDock context={context} />));
  const click = (label: string) => act(() => {
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
  });

  click("Next keyframe");
  click("Next keyframe");
  click("Previous keyframe");
  click("Previous keyframe");

  expect(selected).toEqual([1, 2, 1, 0]);
  expect(useViewerPlaybackStore.getState().currentFrame).toBe(0);
});
