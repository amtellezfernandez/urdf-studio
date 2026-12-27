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
type SessionSnapshot = Snapshot & { past: Snapshot[]; future: Snapshot[] };
type RobotStore = typeof useJointStore | typeof useNativeRobotStructureStore;
const MAX_HISTORY_ENTRIES = 50;
const HISTORY_STORAGE_BUDGET = 1024 * 1024;

function isSessionFrame(value: unknown): value is RecordedKeyframe {
  if (!isRecordedKeyframe(value)) return false;
  return value.joints !== null && !Array.isArray(value.joints) &&
    Object.values(value.joints).every(Number.isFinite) &&
    (value.attach === undefined || typeof value.attach === "string") &&
    (value.detach === undefined || typeof value.detach === "boolean");
}

type SnapshotRecord = Snapshot & { past?: unknown; future?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSnapshot(value: unknown): value is SnapshotRecord {
  if (!isRecord(value)) return false;
  const record = value;
  return Array.isArray(record.frames) && record.frames.every(isSessionFrame) &&
    Number.isFinite(record.time) &&
    (record.autoKey === undefined || typeof record.autoKey === "boolean");
}

function normalizedSnapshot(value: SnapshotRecord): Snapshot {
  return { frames: value.frames, time: value.time, autoKey: value.autoKey === true };
}

function recoverHistory(value: unknown): Snapshot[] {
  if (!Array.isArray(value)) return [];
  const recovered: Snapshot[] = [];
  for (let index = value.length - 1; index >= Math.max(0, value.length - MAX_HISTORY_ENTRIES); index--) {
    if (!isSnapshot(value[index])) break;
    recovered.push(normalizedSnapshot(value[index]));
  }
  return recovered.reverse();
}

function recover(key: string): SessionSnapshot {
  try {
    const saved = JSON.parse(readBrowserStorageItem(key, "session") ?? "null");
    if (isSnapshot(saved)) {
      return {
        ...normalizedSnapshot(saved),
        past: recoverHistory(saved.past),
        future: recoverHistory(saved.future),
      };
    }
  } catch { /* Ignore malformed browser data. */ }
  return { frames: [], time: 0, autoKey: false, past: [], future: [] };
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
    autoKey: saved.autoKey, canUndo: !!saved.past.length, canRedo: !!saved.future.length,
  }));
  const { getState, setState } = useMotion;
  const past: Snapshot[] = saved.past ?? [], future: Snapshot[] = saved.future ?? [];
  const historyEncoding = new WeakMap<Snapshot, { serialized: string; byteLength: number }>();
  const historyEncoder = new TextEncoder();
  const encodeHistorySnapshot = (entry: Snapshot) => {
    let encoded = historyEncoding.get(entry);
    if (!encoded) {
      const serialized = JSON.stringify(entry);
      encoded = { serialized, byteLength: historyEncoder.encode(serialized).byteLength };
      historyEncoding.set(entry, encoded);
    }
    return encoded;
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  let storageWarningShown = false;
  const snapshot = (): Snapshot => ({
    frames: getState().motion.frames,
    time: getState().time,
    autoKey: getState().autoKey,
  });
  const persist = () => {
    const current = snapshot();
    if (!current.frames.length && !current.autoKey && !past.length && !future.length) {
      removeBrowserStorageItem(key, "session");
      return;
    }
    try {
      const storage = resolveBrowserStorage("session");
      if (!storage) throw new Error("Session storage is unavailable");
      const data: SessionSnapshot = {
        ...current,
        past: past.slice(-MAX_HISTORY_ENTRIES),
        future: future.slice(-MAX_HISTORY_ENTRIES),
      };
      const pastEncoded = data.past.map(encodeHistorySnapshot);
      const futureEncoded = data.future.map(encodeHistorySnapshot);
      const pastSerialized = pastEncoded.map(entry => entry.serialized);
      const futureSerialized = futureEncoded.map(entry => entry.serialized);
      const pastBytes = pastEncoded.map(entry => entry.byteLength);
      const futureBytes = futureEncoded.map(entry => entry.byteLength);
      let historyBytes = [...pastBytes, ...futureBytes].reduce((sum, size) => sum + size, 0);
      let pastOffset = 0;
      let futureOffset = 0;
      while (historyBytes > HISTORY_STORAGE_BUDGET &&
          (pastOffset < data.past.length || futureOffset < data.future.length)) {
        const pastCost = pastBytes[pastOffset] ?? -1;
        const futureCost = futureBytes[futureOffset] ?? -1;
        if (pastCost >= futureCost) {
          historyBytes -= pastBytes[pastOffset++];
        } else {
          historyBytes -= futureBytes[futureOffset++];
        }
      }
      const currentSerialized = JSON.stringify(current);
      const serializeWithHistory = (pastEntries: string[], futureEntries: string[]) =>
        `${currentSerialized.slice(0, -1)},"past":[${pastEntries.join(",")}],"future":[${futureEntries.join(",")}]}`;
      const serialized = serializeWithHistory(
        pastSerialized.slice(pastOffset),
        futureSerialized.slice(futureOffset),
      );
      try {
        storage.setItem(key, serialized);
      } catch {
        // Keep the live motion recoverable when history, rather than the clip,
        // is what exceeds the browser's remaining session quota.
        storage.setItem(key, serializeWithHistory([], []));
      }
      storageWarningShown = false;
    } catch {
      if ((current.frames.length || past.length || future.length) && !storageWarningShown) {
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
    const hasPoseDefinitions = "poseJoints" in state
      ? state.poseJoints.length > 0
      : "structure" in state && (state.structure?.joints.length ?? 0) > 0;
    if (hasPoseDefinitions) {
      state.setJointValues(pose);
      return;
    }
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
    if (past.length > MAX_HISTORY_ENTRIES) past.shift();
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
