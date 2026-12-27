import { useCallback, useEffect, useRef, useState } from "react";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { clearDraft, readDraft, storeDraft } from "@/app/pages/index/robotDraftStorage";
import { toast } from "sonner";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";
import type { MeshFiles } from "@/shared/types/feature";

export type ConvertedUrdf = {
  filename: string;
  urdf: string;
  meshFiles: MeshFiles;
  jointValues: Record<string, number>;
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
  jointEdits?: NativeRobotSource["jointEdits"];
  draftId?: string;
  savedAt: string;
};

export const saveConvertedUrdf = (source: ConvertedUrdf) => storeDraft(NATIVE_DRAFT_STORAGE.draftKey, {
  format: "URDF",
  primaryPath: source.filename,
  label: source.filename,
  urdf: source.urdf,
  files: Object.entries(source.meshFiles).map(([path, blob]) => ({ path, blob })),
  jointValues: source.jointValues,
  savedAt: new Date().toISOString(),
});

const writeDraft = async (source: NativeRobotSource, draftId: string): Promise<void> => {
  const files = source.files.map((file) => ({ path: file.webkitRelativePath || file.name, blob: file }));
  const draft: StoredNativeDraft = {
    format: source.format,
    primaryPath: source.primaryPath,
    label: source.label,
    url: source.url,
    files,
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
  const promptShownRef = useRef(false);
  const [recoveryDraft, setRecoveryDraft] = useState<StoredNativeDraft | null>(null);

  useEffect(() => {
    if (hasEnteredWorkspace || nativeRobotSource || promptShownRef.current) return;
    promptShownRef.current = true;
    void readDraft<StoredNativeDraft>(NATIVE_DRAFT_STORAGE.draftKey).then((draft) => {
      if (!draft || hasEnteredWorkspace) return;
      setRecoveryDraft(draft);
    });
  }, [hasEnteredWorkspace, nativeRobotSource, setHasWorldOnlyContent, setNativeRobotSource]);

  useEffect(() => {
    if (!hasEnteredWorkspace) return;
    setRecoveryDraft(null);
  }, [hasEnteredWorkspace]);

  useEffect(() => {
    if (!nativeRobotSource) return;
    const draftId = crypto.randomUUID();
    const { format } = nativeRobotSource;
    void writeDraft(nativeRobotSource, draftId).catch(() => toast.error(`Browser storage could not save the ${format} source.`));
    return useNativeRobotStructureStore.subscribe((state, previous) => {
      if (!state.structure || (state.jointValues === previous.jointValues && state.selectedPath === previous.selectedPath && state.jointEdits === previous.jointEdits)) return;
      try {
        localStorage.setItem(NATIVE_DRAFT_STORAGE.poseKey, JSON.stringify({
          draftId, values: state.jointValues, selectedPath: state.selectedPath, jointEdits: state.jointEdits,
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
      onRecoverUrdf({
        filename: recoveryDraft.label,
        urdf: recoveryDraft.urdf,
        meshFiles: Object.fromEntries(recoveryDraft.files.map(({ path, blob }) => [path, blob])),
        jointValues: recoveryDraft.jointValues ?? {},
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
      }
    } catch { /* Older drafts carry the pose in IndexedDB. */ }
    setNativeRobotSource(source);
    setHasWorldOnlyContent(true);
    setRecoveryDraft(null);
    toast.success(`Recovered native ${source.format} preview`);
  }, [recoveryDraft, onRecoverUrdf, setHasWorldOnlyContent, setNativeRobotSource]);

  const discardNativeRobotDraft = useCallback(() => {
    setRecoveryDraft(null);
    void clearDraft(NATIVE_DRAFT_STORAGE.draftKey).catch(() => toast.error("Could not discard the saved draft."));
  }, []);

  return {
    discardNativeRobotDraft,
    recoverNativeRobot,
    recoveryDraft: recoveryDraft
      ? { label: recoveryDraft.label, savedAt: recoveryDraft.savedAt, format: recoveryDraft.format }
      : null,
  };
};
