import { useCallback, useEffect, useRef, useState } from "react";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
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
  databaseName: "urdfstudio-native-drafts",
  storeName: "latest",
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
  draftId?: string;
  savedAt: string;
};

const openDatabase = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(NATIVE_DRAFT_STORAGE.databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(NATIVE_DRAFT_STORAGE.storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
};

const readDraft = async (): Promise<StoredNativeDraft | null> => {
  const database = await openDatabase();
  if (!database) return null;
  const draft = await new Promise<StoredNativeDraft | null>((resolve) => {
    const request = database.transaction(NATIVE_DRAFT_STORAGE.storeName, "readonly").objectStore(NATIVE_DRAFT_STORAGE.storeName).get(NATIVE_DRAFT_STORAGE.draftKey);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => resolve(null);
  });
  database.close();
  return draft;
};

const storeDraft = async (draft: StoredNativeDraft): Promise<void> => {
  const database = await openDatabase();
  if (!database) throw new Error("Browser storage is unavailable.");
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(NATIVE_DRAFT_STORAGE.storeName, "readwrite");
      transaction.objectStore(NATIVE_DRAFT_STORAGE.storeName).put(draft, NATIVE_DRAFT_STORAGE.draftKey);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const saveConvertedUrdf = (source: ConvertedUrdf) => storeDraft({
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
    draftId,
    savedAt: new Date().toISOString(),
  };
  await storeDraft(draft);
};

const toSource = (draft: StoredNativeDraft): NativeRobotSource => ({
  format: draft.format === "MJCF" ? "MJCF" : "USD",
  primaryPath: draft.primaryPath,
  label: draft.label,
  url: draft.url,
  jointValues: draft.jointValues,
  files: draft.files.map(({ path, blob }) => {
    const file = new File([blob], path.split("/").pop() || "asset", { type: blob.type });
    Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  }),
});

const clearDraft = async (): Promise<void> => {
  const database = await openDatabase();
  if (!database) return;
  await new Promise<void>((resolve) => {
    const transaction = database.transaction(NATIVE_DRAFT_STORAGE.storeName, "readwrite");
    transaction.objectStore(NATIVE_DRAFT_STORAGE.storeName).delete(NATIVE_DRAFT_STORAGE.draftKey);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  });
  database.close();
};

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
    void readDraft().then((draft) => {
      if (!draft || hasEnteredWorkspace) return;
      setRecoveryDraft(draft);
    });
  }, [hasEnteredWorkspace, nativeRobotSource, setHasWorldOnlyContent, setNativeRobotSource]);

  useEffect(() => {
    if (!hasEnteredWorkspace) return;
    setRecoveryDraft(null);
  }, [hasEnteredWorkspace]);

  useEffect(() => {
    if (!nativeRobotSource || nativeRobotSource.format !== "USD") return;
    const draftId = crypto.randomUUID();
    void writeDraft(nativeRobotSource, draftId).catch(() => toast.error("Browser storage could not save the USD source."));
    return useNativeRobotStructureStore.subscribe((state, previous) => {
      if (!state.structure || state.jointValues === previous.jointValues) return;
      try {
        localStorage.setItem(NATIVE_DRAFT_STORAGE.poseKey, JSON.stringify({ draftId, values: state.jointValues }));
      } catch {
        toast.error("Browser storage could not save the USD pose.");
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
      if (recoveryDraft.draftId && pose?.draftId === recoveryDraft.draftId) source.jointValues = pose.values;
    } catch { /* Older drafts carry the pose in IndexedDB. */ }
    setNativeRobotSource(source);
    setHasWorldOnlyContent(true);
    setRecoveryDraft(null);
    toast.success("Recovered native USD preview");
  }, [recoveryDraft, onRecoverUrdf, setHasWorldOnlyContent, setNativeRobotSource]);

  const discardNativeRobotDraft = useCallback(() => {
    setRecoveryDraft(null);
    void clearDraft();
  }, []);

  return {
    discardNativeRobotDraft,
    recoverNativeRobot,
    recoveryDraft: recoveryDraft
      ? { label: recoveryDraft.label, savedAt: recoveryDraft.savedAt, format: recoveryDraft.format }
      : null,
  };
};
