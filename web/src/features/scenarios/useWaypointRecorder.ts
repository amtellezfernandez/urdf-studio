import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { readBrowserStorageItem, removeBrowserStorageItem, resolveBrowserStorage } from "@/shared/lib/browserStorage";
import { useJointStore } from "@/shared/store/useJointStore";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { isRecordedKeyframe } from "./motionLibrary";
import { appendCurveSample, compileMotion, insertKey, keyTime, type Motion, type RecordedKeyframe } from "./waypointRecording";
import { WAYPOINT_RECORDER_PARAMS } from "./waypointRecorderParams";
import { subscribeCompletedJointDrag } from "@/features/viewer/useJointDragUndo";
import { toast } from "sonner";

type Pose = RecordedKeyframe["joints"];
type Snapshot = { frames: RecordedKeyframe[]; time: number; autoKey: boolean };
type RobotStore = typeof useJointStore | typeof useNativeRobotStructureStore;
function recover(key: string): Snapshot {
  try {
    const saved = JSON.parse(readBrowserStorageItem(key, "session") ?? "null");
    if (Array.isArray(saved?.frames) && saved.frames.every(isRecordedKeyframe) &&
        Number.isFinite(saved.time)) return { ...saved, autoKey: saved.autoKey === true };
  } catch { /* Ignore malformed browser data. */ }
  return { frames: [], time: 0, autoKey: false };
}

// One instance per workspace. Both editors subscribe to this same clock and action.
export function createMotionEngine(robot: RobotStore, identity: string) {
  const key = "studio-motion-v1:" + identity;
  const saved = recover(key);
  const useMotion = create<{
    motion: Motion; time: number; mode: "idle" | "record" | "play";
    autoKey: boolean; canUndo: boolean; canRedo: boolean;
  }>(() => ({
    motion: compileMotion(saved.frames), time: saved.time, mode: "idle",
    autoKey: saved.autoKey, canUndo: false, canRedo: false,
  }));
  const { getState, setState } = useMotion;
  const past: Snapshot[] = [], future: Snapshot[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let storageWarningShown = false;
  const snapshot = (): Snapshot => ({
    frames: getState().motion.frames,
    time: getState().time,
    autoKey: getState().autoKey,
  });
  const persist = () => {
    const saved = snapshot();
    if (!saved.frames.length && !saved.autoKey) {
      removeBrowserStorageItem(key, "session");
      return;
    }
    try {
      const storage = resolveBrowserStorage("session");
      if (!storage) throw new Error("Session storage is unavailable");
      storage.setItem(key, JSON.stringify(saved));
      storageWarningShown = false;
    } catch {
      if (saved.frames.length && !storageWarningShown) {
        toast.warning("Motion recovery could not be saved because session storage is unavailable or full.");
        storageWarningShown = true;
      }
    }
  };
  const stop = () => {
    clearInterval(timer);
    if (getState().mode !== "idle") {
      setState({ mode: "idle" });
      persist();
    }
  };
  const apply = (time: number) => {
    const { motion } = getState();
    setState({ time });
    if (!motion.frames.length) return;
    const state = robot.getState();
    const pose = motion.evaluate(time);
    const values = { ...state.jointValues };
    for (const id of Object.keys(pose)) {
      if (Object.prototype.hasOwnProperty.call(values, id)) values[id] = pose[id];
    }
    state.setJointValues(values);
  };
  const restore = ({ frames, time }: Pick<Snapshot, "frames" | "time">, preview = true) => {
    setState({ motion: compileMotion(frames), time, canUndo: !!past.length, canRedo: !!future.length });
    if (preview) apply(time);
    persist();
  };
  const checkpoint = () => {
    past.push(snapshot());
    if (past.length > 50) past.shift();
    future.length = 0;
  };
  const edit = (frames: RecordedKeyframe[], time = getState().time, preview = true) => {
    stop();
    checkpoint();
    restore({ frames, time }, preview);
  };
  const history = (from: Snapshot[], to: Snapshot[]) => {
    stop();
    const entry = from.pop();
    if (!entry) return;
    to.push(snapshot());
    restore(entry);
  };
  const seek = (time: number) => {
    if (!Number.isFinite(time)) return;
    stop();
    apply(keyTime(time));
  };
  const keyPose = (joints: Pose) => {
    const { motion, time } = getState();
    edit(insertKey(motion.frames, { time_s: time, joints }), time, false);
  };
  const update = (index: number, patch: Partial<RecordedKeyframe>) => {
    const { frames } = getState().motion;
    if (!frames[index]) return;
    edit(frames.map((frame, i) => index === i ? { ...frame, ...patch } : frame), undefined, false);
  };
  const remove = (index: number, id?: string) => {
    const { frames } = getState().motion;
    const frame = frames[index];
    if (!frame) return;
    if (id !== undefined) {
      const joints = { ...frame.joints };
      delete joints[id];
      if (Object.keys(joints).length || frame.attach || frame.detach) {
        edit(frames.map((f, i) => i === index ? { ...frame, joints } : f));
        return;
      }
    }
    edit(frames.filter((_, i) => i !== index));
  };
  const move = (index: number, time: number, id?: string, value?: number) => {
    const { frames } = getState().motion;
    const frame = frames[index];
    if (!frame || !Number.isFinite(time)) return;
    const time_s = keyTime(time);
    const remaining = frames.slice();
    remaining.splice(index, 1);
    let key = { ...frame, time_s };
    if (id !== undefined) {
      const joints = { ...frame.joints };
      delete joints[id];
      if (Object.keys(joints).length || frame.attach || frame.detach) remaining.push({ ...frame, joints });
      key = { time_s, joints: { [id]: value ?? frame.joints[id] } };
      remaining.sort((a, b) => a.time_s - b.time_s);
    }
    edit(insertKey(remaining, key), time_s);
  };
  const replay = () => {
    stop();
    const { motion, time } = getState();
    if (!motion.frames.length) return;
    const offset = time >= motion.duration ? 0 : time;
    const start = performance.now();
    apply(offset);
    setState({ mode: "play" });
    timer = setInterval(() => {
      const current = Math.min(motion.duration, offset + (performance.now() - start) / 1000);
      apply(current);
      if (current >= motion.duration) stop();
    }, WAYPOINT_RECORDER_PARAMS.replayIntervalMs);
  };
  const startRecording = () => {
    stop();
    checkpoint();
    const start = performance.now();
    const sample = (time: number) => ({ time_s: time, joints: { ...robot.getState().jointValues } });
    setState({ mode: "record", motion: compileMotion([sample(0)]), time: 0, canUndo: true, canRedo: false });
    timer = setInterval(() => {
      const time = keyTime((performance.now() - start) / 1000);
      const motion = getState().motion;
      const frame = sample(time);
      const frames = [...motion.frames, frame];
      appendCurveSample(motion.curves, frame);
      setState({ motion: { ...motion, frames, duration: time }, time });
    }, WAYPOINT_RECORDER_PARAMS.recordIntervalMs);
  };
  const connect = () => {
    // Listen only to committed gestures. Playback, draft restoration and scrubbing
    // also write joint values, but must never create keys.
    const unsubscribe = subscribeCompletedJointDrag(robot, (joint, _before, after) => {
      if (getState().autoKey && getState().mode === "idle" &&
          robot.getState().jointValues[joint] === after) keyPose({ [joint]: after });
    });
    const flush = () => { stop(); };
    window.addEventListener("pagehide", flush);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      flush();
    };
  };
  const toggleAuto = () => {
    setState({ autoKey: !getState().autoKey });
    persist();
  };
  return {
    useMotion, connect, stop, seek, replay, startRecording, move, remove,
    toggleAuto,
    addKeyframe: () => keyPose({ ...robot.getState().jointValues }),
    undo: () => history(past, future), redo: () => history(future, past),
    clear: () => edit([], 0),
    setKeyframeAttach: (i: number, attach: string | null) => update(i, { attach: attach ?? undefined }),
    setKeyframeDetach: (i: number, detach: boolean) => update(i, { detach }),
    loadKeyframes: (frames: RecordedKeyframe[]) => edit(frames, 0),
  };
}

export type MotionEngine = ReturnType<typeof createMotionEngine>;

export function useWaypointRecorder(native: boolean, identity: string) {
  const engine = useMemo(() => createMotionEngine(
    native ? useNativeRobotStructureStore : useJointStore, identity
  ), [native, identity]);
  useEffect(engine.connect, [engine]);
  return engine;
}
