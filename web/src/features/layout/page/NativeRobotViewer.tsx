import { useGPUMode } from "@/shared/hooks/use-gpu-mode";
import { studioViewportSettings } from "@/features/viewer/ViewerSceneChrome";
import { useJointDragUndo, type JointDragHistory } from "@/features/viewer/useJointDragUndo";
import { useEffect, useRef, useState } from "react";
import {
  useNativeRobotStructureStore,
  type NativeRobotStructure,
  type JointEdit,
} from "@/features/layout/page/nativeRobotStructure";
import type { MjModel } from "@mujoco/mujoco";

type MujocoFrameWindow = Window & {
  getCompiledMJCFModel?: () => MjModel | null;
  getLiveQposSnapshot?: () => Float64Array | null;
};

export type NativeRobotFormat = "MJCF" | "USD";

export type NativeRobotSource = {
  format: NativeRobotFormat;
  viewerRevision?: number;
  files: File[];
  primaryPath: string;
  label: string;
  jointValues?: Record<string, number>;
  selectedPath?: string | null;
  dragHistory?: JointDragHistory;
  jointEdits?: Record<string, JointEdit>;
  url?: string;
};

type NativeRobotViewerProps = {
  source: NativeRobotSource;
  onLoaded?: () => void;
};

const pathForFile = (file: File): string =>
  (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;

export const NativeRobotViewer = ({ source, onLoaded }: NativeRobotViewerProps) => {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const { gpuMode } = useGPUMode();
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [axisNotice, setAxisNotice] = useState<string | null>(null);
  const setStructure = useNativeRobotStructureStore((state) => state.setStructure);
  const setCompiledMJCFModel = useNativeRobotStructureStore((state) => state.setCompiledMJCFModel);
  const setJointValues = useNativeRobotStructureStore((state) => state.setJointValues);
  const selectedPath = useNativeRobotStructureStore((state) => state.selectedPath);
  const hiddenPaths = useNativeRobotStructureStore((state) => state.hiddenPaths);
  const jointValues = useNativeRobotStructureStore((state) => state.jointValues);
  const jointEdits = useNativeRobotStructureStore(state => state.jointEdits);
  const viewerValues = useRef<Record<string, number> | null>(null);
  const { record, apply, restoreSavedHistory } = useJointDragUndo(source, useNativeRobotStructureStore, (path, target, expected) => {
    const state = useNativeRobotStructureStore.getState();
    if (!state.structure) return false;
    const joint = state.structure?.joints.find(item => item.path === path);
    if (!joint || state.jointValues[path] !== expected || !Number.isFinite(target) ||
        target < (joint.lowerLimit ?? -Infinity) || target > (joint.upperLimit ?? Infinity)) return "stale";
    state.setJointValue(path, target);
    if (useNativeRobotStructureStore.getState().jointValues[path] !== target) return "stale";
    state.selectPath(path);
    return true;
  }, source.dragHistory, useNativeRobotStructureStore.getState().setDragHistory);

  useEffect(() => {
    setStructure(null);
  }, [setStructure, source]);

  useEffect(() => {
    setCompiledMJCFModel(null);
    return () => setCompiledMJCFModel(null);
  }, [setCompiledMJCFModel, source]);

  useEffect(() => {
    setLoaded(false);
    setError(null);
    setAxisNotice(null);
  }, [source]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === "NATIVE_DRAG_HISTORY" && ["undo", "redo"].includes(event.data.command)) {
        apply(event.data.command === "redo");
      }
      if (event.data?.type === "NATIVE_DRAG_END") {
        const { path, before, after } = event.data;
        const state = useNativeRobotStructureStore.getState();
        const joint = state.structure?.joints.find(item => item.path === path);
        if (joint && state.jointValues[path] === after &&
            before >= (joint.lowerLimit ?? -Infinity) && before <= (joint.upperLimit ?? Infinity)) {
          record(path, before, after);
        }
      }
      if (event.data?.type === "NATIVE_JOINT_CHANGE") {
        const { path, value } = event.data;
        const state = useNativeRobotStructureStore.getState();
        const joint = state.structure?.joints.find(item => item.path === path);
        if (!joint || !Number.isFinite(value) || value < (joint.lowerLimit ?? -Infinity) ||
            value > (joint.upperLimit ?? Infinity)) return;
        state.setJointValue(path, value);
        viewerValues.current = useNativeRobotStructureStore.getState().jointValues;
      }
      if (event.data?.type === "NATIVE_SELECT") {
        const { structure, selectPath } = useNativeRobotStructureStore.getState();
        const path = event.data.path;
        if (path === null || structure?.joints.some(item => item.path === path) ||
            structure?.links.some(item => item.path === path)) selectPath(path);
      }
      if (event.data?.type === "IFRAME_READY") setReady(true);
      if (event.data?.type === "USD_AXIS_ADAPTER") {
        const adapter = event.data;
        const source = adapter.sourceUpAxis ? String(adapter.sourceUpAxis).toUpperCase() : "?";
        const target = adapter.targetUpAxis ? String(adapter.targetUpAxis).toUpperCase() : "Z";
        setAxisNotice(adapter.warning || `Axis ${source} → ${target}`);
        if (adapter.warning) console.warn(adapter.warning);
      }
      if (event.data?.type === "USD_STRUCTURE" || event.data?.type === "MJCF_STRUCTURE") {
        const structure = event.data.structure as NativeRobotStructure;
        setStructure(structure);
        const frame = frameRef.current?.contentWindow as MujocoFrameWindow | null;
        setCompiledMJCFModel(
          source.format === "MJCF" ? frame?.getCompiledMJCFModel?.() ?? null : null,
          source.format === "MJCF" && frame?.getLiveQposSnapshot ? () => frame.getLiveQposSnapshot?.() ?? null : null,
        );
        for (const [path, edit] of Object.entries(source.jointEdits ?? {})) {
          useNativeRobotStructureStore.getState().editJoint(path, edit);
        }
        if (source.jointValues) setJointValues(source.jointValues);
        if (source.selectedPath && structure.joints.some(joint => joint.path === source.selectedPath)) {
          useNativeRobotStructureStore.getState().selectPath(source.selectedPath);
        }
        // Applying the recovered pose must finish before Redo becomes available.
        restoreSavedHistory();
      }
      if (event.data?.type === "SCENE_LOADED" || event.data?.type === "USD_LOADED") {
        setLoaded(true);
        onLoaded?.();
      }
      if (event.data?.type === "ERROR") setError(String(event.data.error));
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onLoaded, setCompiledMJCFModel, setJointValues, setStructure, source.format, source.jointValues, source.selectedPath, source.jointEdits, restoreSavedHistory, record, apply]);

  useEffect(() => {
    if (!ready || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage({
      type: "STUDIO_VIEWPORT",
      ...studioViewportSettings(gpuMode),
    }, window.location.origin);
  }, [ready, gpuMode]);

  useEffect(() => {
    if (!ready || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage({
      type: source.format === "USD" ? "USD_SELECT_PRIM" : "MJCF_SELECT_PATH",
      path: selectedPath,
    }, window.location.origin);
  }, [ready, loaded, selectedPath, source.format]);

  useEffect(() => {
    if (!ready || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage(
      { type: source.format === "USD" ? "USD_SET_HIDDEN_PRIMS" : "MJCF_SET_HIDDEN", paths: Array.from(hiddenPaths) },
      "*"
    );
  }, [hiddenPaths, ready, source.format]);

  useEffect(() => {
    if (!ready || !frameRef.current?.contentWindow) return;
    // A delayed echo of a drag sample would rewind the pose in the iframe.
    if (jointValues === viewerValues.current) return;
    frameRef.current.contentWindow.postMessage({ type: `${source.format}_SET_JOINT_VALUES`, values: jointValues, edits: jointEdits }, window.location.origin);
  }, [jointValues, jointEdits, ready, source.format]);

  useEffect(() => {
    if (!ready || !frameRef.current?.contentWindow) return;
    const target = frameRef.current.contentWindow;
    if (source.url && source.format === "USD") {
      target.postMessage({ type: "USD_LOAD_URL", url: source.url }, "*");
      return;
    }
    void Promise.all(
      source.files.map(async (file) => ({
        path: pathForFile(file),
        buffer: await file.arrayBuffer(),
      }))
    ).then((entries) => {
      if (source.format === "USD") {
        target.postMessage(
          { type: "USD_LOAD_ENTRIES", entries, primaryPath: source.primaryPath },
          "*",
          entries.map((entry) => entry.buffer)
        );
      } else {
        const primary = entries.find((entry) => entry.path === source.primaryPath);
        if (!primary) throw new Error(`Primary MJCF file not found: ${source.primaryPath}`);
        target.postMessage(
          {
            type: "LOAD_SCENE",
            root: source.primaryPath,
            xml: new TextDecoder().decode(primary.buffer),
            files: entries,
          },
          "*",
          entries.map((entry) => entry.buffer)
        );
      }
    }).catch((loadError) => setError(String(loadError)));
  }, [ready, source]);

  const frameSrc = source.format === "USD" ? "/usd-viewer/usd.html" : "/mujoco/mujoco.html";
  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <iframe
        ref={frameRef}
        title={`${source.format} preview for ${source.label}`}
        src={frameSrc}
        className="h-full w-full border-0 bg-background"
        allow="fullscreen"
      />
      {!loaded && !error ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 border-b border-border/40 bg-background/85 px-3 py-2 text-xs text-muted-foreground backdrop-blur-sm">
          Loading {source.format} scene…
        </div>
      ) : null}
      {error ? (
        <div className="absolute inset-x-3 bottom-3 rounded-md border border-destructive/40 bg-background/95 p-3 text-xs text-destructive shadow-lg">
          {source.format} scene failed to load: {error}
        </div>
      ) : null}
      {axisNotice && source.format === "USD" ? (
        <div className="pointer-events-none absolute right-3 top-3 rounded-md border border-border/50 bg-background/85 px-2 py-1 text-[10px] text-muted-foreground shadow-sm backdrop-blur-sm">
          {axisNotice}
        </div>
      ) : null}
    </div>
  );
};
