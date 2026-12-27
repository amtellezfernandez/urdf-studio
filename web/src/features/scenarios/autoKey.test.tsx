/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createStore } from "zustand";
import { useJointStore } from "@/shared/store/useJointStore";
import { createMotionEngine } from "./useWaypointRecorder";
import { useJointDragUndo } from "@/features/viewer/useJointDragUndo";

it("auto-keys completed drags only, excluding ordinary pose writes and undo", () => {
  const state = createStore<{ jointValues: Record<string, number>; setJointValues: (v: Record<string, number>) => void }>()(
    (set) => ({ jointValues: { wrist: 0 }, setJointValues: jointValues => set({ jointValues }) })
  );
  const store = state as unknown as typeof useJointStore;
  const engine = createMotionEngine(store, "auto-key-test");
  let record: ((joint: string, before: number, after: number) => void) | undefined;
  function Harness() {
    ({ record } = useJointDragUndo({}, store, () => true));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const disconnect = engine.connect();
  try {
    act(() => root.render(<Harness />));
    engine.toggleAuto();
    act(() => state.getState().setJointValues({ wrist: 0.25 }));
    expect(engine.useMotion.getState().motion.frames).toHaveLength(0);

    act(() => record!("wrist", 0, 0.25));
    expect(engine.useMotion.getState().motion.frames[0].joints).toEqual({ wrist: 0.25 });

    engine.startRecording();
    const recordedCount = engine.useMotion.getState().motion.frames.length;
    act(() => record!("wrist", 0.25, 0.5));
    expect(engine.useMotion.getState().motion.frames).toHaveLength(recordedCount);
    engine.stop();
  } finally {
    disconnect();
    act(() => root.unmount());
  }
});

it("publishes fresh motion and frame references while recording", async () => {
  const state = createStore<{ jointValues: Record<string, number>; setJointValues: (v: Record<string, number>) => void }>()(
    (set) => ({ jointValues: { wrist: 0 }, setJointValues: jointValues => set({ jointValues }) })
  );
  const engine = createMotionEngine(state as unknown as typeof useJointStore, "recording-reference-test");
  const disconnect = engine.connect();
  try {
    engine.startRecording();
    const before = engine.useMotion.getState().motion;
    const beforeFrames = before.frames;
    await new Promise(resolve => setTimeout(resolve, 80));
    const after = engine.useMotion.getState().motion;
    expect(after).not.toBe(before);
    expect(after.frames).not.toBe(beforeFrames);
    expect(after.frames.length).toBeGreaterThan(beforeFrames.length);
    engine.stop();
  } finally {
    disconnect();
  }
});

it("recovers Auto Key without keying restored poses and keys the next completed drag", () => {
  const state = createStore<{ jointValues: Record<string, number>; setJointValues: (v: Record<string, number>) => void }>()(
    (set) => ({ jointValues: { wrist: 0 }, setJointValues: jointValues => set({ jointValues }) })
  );
  const store = state as unknown as typeof useJointStore;
  const first = createMotionEngine(store, "auto-key-recovery-test");
  first.loadKeyframes([{ time_s: 0, joints: { wrist: 0.1 } }]);
  first.toggleAuto();
  const recovered = createMotionEngine(store, "auto-key-recovery-test");
  expect(recovered.useMotion.getState().autoKey).toBe(true);

  let record: ((joint: string, before: number, after: number) => void) | undefined;
  function Harness() {
    ({ record } = useJointDragUndo({}, store, () => true));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const disconnect = recovered.connect();
  try {
    act(() => root.render(<Harness />));
    act(() => state.getState().setJointValues({ wrist: 0.4 }));
    expect(recovered.useMotion.getState().motion.frames).toHaveLength(1);

    recovered.seek(1);
    act(() => state.getState().setJointValues({ wrist: 0.8 }));
    act(() => record!("wrist", 0.4, 0.8));
    expect(recovered.useMotion.getState().motion.frames).toHaveLength(2);
    expect(recovered.useMotion.getState().motion.frames[1]).toEqual({ time_s: 1, joints: { wrist: 0.8 } });
  } finally {
    disconnect();
    act(() => root.unmount());
  }
});
