import { useCallback, useEffect, useRef, useState } from "react";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { clearDraft, readDraft, storeDraft, rememberDraft } from "@/app/pages/index/robotDraftStorage";
import { resolveDraftId } from "./draftIdentity";
import { toast } from "sonner";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";
import type { UrdfCheckpoint } from "./useLocalUrdfDraft";
import type { MeshFiles } from "@/shared/types/feature";

export type ConvertedUrdf = {
  filename: string;
  urdf: string;
  meshFiles: MeshFiles;
  jointValues: Record<string, number>;
  dragHistory?: NativeRobotSource["dragHistory"];
  selectedJoint?: string | null;
  draftId?: string;
  checkpoint?: UrdfCheckpoint;
};

const NATIVE_DRAFT_STORAGE = {
  draftKey: "source",
  poseKey: "urdfstudio-native-draft-pose",
} as const;

type StoredNativeDraft = {
  format: NativeRobotSource["format"] | "URDF";
  urdf?: string;
  primaryPath: string;
  label: string;
  url?: string;
  files: Array<{ path: string; blob: Blob }>;
  jointValues?: Record<string, number>;
  selectedJoint?: string | null;
  selectedPath?: string | null;
  dragHistory?: NativeRobotSource["dragHistory"];
  jointEdits?: NativeRobotSource["jointEdits"];
  checkpoint?: NativeCheckpoint;
  urdfCheckpoint?: UrdfCheckpoint;
  draftId?: string;
  savedAt: string;
};

export const saveConvertedUrdf = (source: ConvertedUrdf, draftId?: string) => storeDraft(NATIVE_DRAFT_STORAGE.draftKey, {
  format: "URDF",
  draftId,
  primaryPath: source.filename,
  label: source.filename,
  urdf: source.urdf,
  urdfCheckpoint: source.checkpoint,
  files: Object.entries(source.meshFiles).map(([path, blob]) => ({ path, blob })),
  jointValues: source.jointValues,
  dragHistory: source.dragHistory,
  selectedJoint: source.selectedJoint,
  savedAt: new Date().toISOString(),
});

type NativeCheckpoint = Pick<NativeRobotSource, "jointValues" | "jointEdits" | "selectedPath">;

const writeDraft = async (source: NativeRobotSource, draftId: string, checkpoint?: NativeCheckpoint): Promise<void> => {
  const files = source.files.map((file) => ({ path: file.webkitRelativePath || file.name, blob: file }));
  const draft: StoredNativeDraft = {
    format: source.format,
    primaryPath: source.primaryPath,
    label: source.label,
    url: source.url,
    files,
    checkpoint,
    selectedPath: source.selectedPath,
    dragHistory: source.dragHistory,
    jointValues: source.jointValues,
    jointEdits: source.jointEdits,
    draftId,
    savedAt: new Date().toISOString(),
  };
  await storeDraft(NATIVE_DRAFT_STORAGE.draftKey, draft);
};

const toSource = (draft: StoredNativeDraft): NativeRobotSource => ({
  format: draft.format === "MJCF" ? "MJCF" : "USD",
  primaryPath: draft.primaryPath,
  label: draft.label,
  url: draft.url,
  jointValues: draft.jointValues,
  selectedPath: draft.selectedPath,
  dragHistory: draft.dragHistory,
  jointEdits: draft.jointEdits,
  files: draft.files.map(({ path, blob }) => {
    const file = new File([blob], path.split("/").pop() || "asset", { type: blob.type });
    Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  }),
});

type UseNativeRobotDraftParams = {
  onRecoverUrdf: (source: ConvertedUrdf) => void;
  hasEnteredWorkspace: boolean;
  nativeRobotSource: NativeRobotSource | null;
  setHasWorldOnlyContent: (value: boolean) => void;
  setNativeRobotSource: (source: NativeRobotSource | null) => void;
};

export const useNativeRobotDraft = ({
  onRecoverUrdf,
  hasEnteredWorkspace,
  nativeRobotSource,
  setHasWorldOnlyContent,
  setNativeRobotSource,
}: UseNativeRobotDraftParams) => {
  const [checkpoint, setCheckpoint] = useState<NativeCheckpoint>();
  const active = useRef<{ source: NativeRobotSource; id: string } | null>(null);
  const restored = useRef<{ source: NativeRobotSource; checkpoint?: NativeCheckpoint; draftId?: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [recoveryDraft, setRecoveryDraft] = useState<StoredNativeDraft | null>(null);

  useEffect(() => {
    if (hasEnteredWorkspace || nativeRobotSource) {
      setRecoveryDraft(null);
      return;
    }
    let cancelled = false;
    void readDraft<StoredNativeDraft>(NATIVE_DRAFT_STORAGE.draftKey).then((draft) => {
      if (cancelled) return;
      setRecoveryDraft(draft);
      setReady(true);
    });
    return () => { cancelled = true; };
  }, [hasEnteredWorkspace, nativeRobotSource]);

  useEffect(() => {
    if (!nativeRobotSource) {
      active.current = null;
      setCheckpoint(undefined);
      return;
    }
    const restoredSource = restored.current?.source === nativeRobotSource ? restored.current : undefined;
    const draftId = resolveDraftId(restoredSource?.draftId);
    // Strict Mode can replay this effect for the same source.
    const saved = restoredSource?.checkpoint;
    if (!restoredSource) restored.current = null;
    setCheckpoint(saved);
    active.current = { source: nativeRobotSource, id: draftId };
    const { format } = nativeRobotSource;
    void writeDraft(nativeRobotSource, draftId, saved).then(() => {
      if (active.current?.id === draftId) rememberDraft(NATIVE_DRAFT_STORAGE.draftKey, draftId);
    }).catch(() => toast.error(`Browser storage could not save the ${format} source.`));
    return useNativeRobotStructureStore.subscribe((state, previous) => {
      if (!state.structure || (state.jointValues === previous.jointValues && state.selectedPath === previous.selectedPath && state.jointEdits === previous.jointEdits && state.dragHistory === previous.dragHistory)) return;
      try {
        localStorage.setItem(NATIVE_DRAFT_STORAGE.poseKey, JSON.stringify({
          draftId, values: state.jointValues, selectedPath: state.selectedPath, jointEdits: state.jointEdits,
          dragHistory: state.dragHistory,
        }));
      } catch {
        toast.error(`Browser storage could not save the ${format} pose.`);
      }
    });
  }, [nativeRobotSource]);

  const recoverNativeRobot = useCallback(() => {
    if (!recoveryDraft) return;
    if (recoveryDraft.format === "URDF") {
      if (!recoveryDraft.urdf) {
        toast.error("The saved URDF is missing its robot description.");
        return;
      }
      let jointValues = recoveryDraft.jointValues ?? {};
      let dragHistory = recoveryDraft.dragHistory;
      let selectedJoint = recoveryDraft.selectedJoint ?? null;
      try {
        const pose = JSON.parse(localStorage.getItem("urdfstudio-local-urdf-pose") ?? "null");
        if (recoveryDraft.draftId && pose?.draftId === recoveryDraft.draftId && pose.values) {
          jointValues = pose.values;
          dragHistory = pose.dragHistory;
          selectedJoint = typeof pose.selectedJoint === "string" ? pose.selectedJoint : null;
        }
      } catch { /* Use the snapshot pose. */ }
      onRecoverUrdf({
        filename: recoveryDraft.label,
        urdf: recoveryDraft.urdf,
        meshFiles: Object.fromEntries(recoveryDraft.files.map(({ path, blob }) => [path, blob])),
        jointValues,
        dragHistory,
        selectedJoint,
        draftId: recoveryDraft.draftId,
        checkpoint: recoveryDraft.urdfCheckpoint,
      });
      setRecoveryDraft(null);
      return;
    }
    const source = toSource(recoveryDraft);
    try {
      const pose = JSON.parse(localStorage.getItem(NATIVE_DRAFT_STORAGE.poseKey) ?? "null");
      if (recoveryDraft.draftId && pose?.draftId === recoveryDraft.draftId) {
        source.jointValues = pose.values;
        source.selectedPath = pose.selectedPath;
        source.jointEdits = pose.jointEdits;
        source.dragHistory = pose.dragHistory;
      }
    } catch { /* Older drafts carry the pose in IndexedDB. */ }
    restored.current = { source, checkpoint: recoveryDraft.checkpoint, draftId: recoveryDraft.draftId };
    setNativeRobotSource(source);
    setHasWorldOnlyContent(true);
    setRecoveryDraft(null);
    toast.success(`Recovered native ${source.format} preview`);
  }, [recoveryDraft, onRecoverUrdf, setHasWorldOnlyContent, setNativeRobotSource]);

  const discardNativeRobotDraft = useCallback(() => {
    setRecoveryDraft(null);
    void clearDraft(NATIVE_DRAFT_STORAGE.draftKey).catch(() => toast.error("Could not discard the saved draft."));
  }, []);

  const saveNative = async () => {
    const current = active.current;
    const { structure, jointValues, jointEdits, selectedPath, dragHistory } = useNativeRobotStructureStore.getState();
    if (!current || !structure) throw new Error("Wait for the robot to finish loading.");
    const saved = { jointValues, jointEdits, selectedPath };
    await writeDraft({ ...current.source, ...saved, dragHistory }, current.id, saved);
    if (active.current === current) setCheckpoint(saved);
  };

  const revertNative = () => {
    if (!nativeRobotSource || !checkpoint) return;
    // Reload the original model so edits made since Save cannot survive in the viewer.
    const source = {
      ...nativeRobotSource,
      ...checkpoint,
      dragHistory: undefined,
      viewerRevision: (nativeRobotSource.viewerRevision ?? 0) + 1,
    };
    restored.current = { source, checkpoint };
    setNativeRobotSource(source);
  };

  return {
    saveNative, ready,
    revertNative,
    canRevertNative: Boolean(checkpoint),
    discardNativeRobotDraft,
    recoverNativeRobot,
    recoveryDraft: recoveryDraft
      ? { draftId: recoveryDraft.draftId, label: recoveryDraft.label, savedAt: recoveryDraft.savedAt, format: recoveryDraft.format }
      : null,
  };
};
