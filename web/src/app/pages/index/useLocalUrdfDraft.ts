import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { clearDraft, readDraft, storeDraft, rememberDraft } from "@/app/pages/index/robotDraftStorage";
import { saveConvertedUrdf } from "./useNativeRobotDraft";
import { resolveDraftId } from "./draftIdentity";
import { useJointStore } from "@/shared/store/useJointStore";
import type { LoadUrdfTextOptions } from "@/features/urdf/loader/urdfLoaderTypes";

const DRAFT_KEY = "local-urdf";
const POSE_KEY = "urdfstudio-local-urdf-pose";
const SAVE_DELAY_MS = 600;

export type UrdfCheckpoint = { content: string; jointValues: Record<string, number> };

type LocalUrdfDraft = LoadUrdfTextOptions & {
  checkpoint?: UrdfCheckpoint;
  content: string;
  filename: string;
  savedAt: string;
  draftId?: string;
  jointValues?: Record<string, number>;
};

type LocalUrdfDraftParams = LoadUrdfTextOptions & {
  enabled: boolean;
  converted: boolean;
  convertedDraftId?: string;
  convertedCheckpoint?: UrdfCheckpoint;
  hasEnteredWorkspace: boolean;
  content: string;
  loadRevision: number;
  selectedJoint: string | null;
  onRecoverPose: (values: Record<string, number>, joint: string | null, checkpoint?: UrdfCheckpoint) => void;
  loadUrdfText: (content: string, options: LoadUrdfTextOptions) => void;
};

export function useLocalUrdfDraft({
  enabled, converted, convertedCheckpoint, convertedDraftId, hasEnteredWorkspace, content, filename, activePath, basePath,
  meshFiles, packageRoots, urdfDocuments, loadUrdfText, loadRevision, selectedJoint, onRecoverPose,
}: LocalUrdfDraftParams) {
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<LocalUrdfDraft | null>(null);
  const lastSnapshot = useRef<string | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const draftId = useRef<string | undefined>(undefined);
  const checkpoint = useRef<UrdfCheckpoint | undefined>(undefined);
  const recovering = useRef(false);
  const selection = useRef(selectedJoint);
  const savePose = useCallback(() => {
    const { jointValues: values, dragHistory } = useJointStore.getState();
    try {
      localStorage.setItem(POSE_KEY, JSON.stringify({
        draftId: draftId.current, values, dragHistory, selectedJoint: selection.current,
      }));
    } catch {
      toast.error("Browser storage could not save the URDF pose.");
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const recoveredDraftId = recovering.current
      ? draftId.current
      : converted ? convertedDraftId : undefined;
    if (!recovering.current) {
      checkpoint.current = convertedCheckpoint;
      if (!converted) useJointStore.setState({ dragHistory: undefined });
    }
    recovering.current = false;
    const id = resolveDraftId(recoveredDraftId);
    draftId.current = id;
    // Keep rapid joint updates independent of the much larger mesh snapshot.
    return useJointStore.subscribe((state, previous) => {
      if (state.jointValues === previous.jointValues && state.dragHistory === previous.dragHistory) return;
      savePose();
    });
  }, [enabled, loadRevision, savePose]);

  useEffect(() => {
    selection.current = selectedJoint;
    if (enabled) savePose();
  }, [enabled, selectedJoint, savePose]);

  useEffect(() => {
    if (hasEnteredWorkspace) {
      setDraft(null);
      return;
    }
    let cancelled = false;
    void readDraft<LocalUrdfDraft>(DRAFT_KEY).then((saved) => {
      if (cancelled) return;
      if (saved?.content?.trim()) setDraft(saved);
      setReady(true);
    });
    return () => { cancelled = true; };
  }, [hasEnteredWorkspace]);

  const save = useCallback(async (urdf: string, manual?: UrdfCheckpoint) => {
    if (!enabled || !filename || !urdf.trim()) return;
    window.clearTimeout(timer.current);
    // Keep the text, original path and all mesh aliases in a single transaction.
    const id = draftId.current;
    const { jointValues, dragHistory } = useJointStore.getState();
    if (converted) {
      await saveConvertedUrdf({ filename, urdf, meshFiles: meshFiles ?? {}, jointValues,
        dragHistory, selectedJoint: selection.current, checkpoint: manual ?? checkpoint.current }, id);
    } else await storeDraft(DRAFT_KEY, {
      checkpoint: manual ?? checkpoint.current,
      content: urdf, filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments,
      draftId: id,
      jointValues,
      savedAt: new Date().toISOString(),
    });
    if (id && id === draftId.current) {
      rememberDraft(converted ? "source" : DRAFT_KEY, id);
      if (manual) checkpoint.current = manual;
    }
  }, [enabled, converted, filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments]);

  useEffect(() => {
    if (!enabled || !content.trim()) return;
    const flush = () => {
      void save(content).catch(() => toast.error("Could not save the URDF draft in browser storage."));
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    if (lastSnapshot.current !== draftId.current) {
      lastSnapshot.current = draftId.current;
      flush();
    } else {
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
    }
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, content, save]);

  const recover = () => {
    if (!draft) return;
    const { content, filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments } = draft;
    let values = draft.jointValues;
    let joint = null;
    useJointStore.setState({ dragHistory: undefined });
    try {
      const pose = JSON.parse(localStorage.getItem(POSE_KEY) ?? "null");
      if (draft.draftId && pose?.draftId === draft.draftId && pose.values) {
        values = pose.values;
        useJointStore.setState({ dragHistory: pose.dragHistory });
        if (typeof pose.selectedJoint === "string") joint = pose.selectedJoint;
      }
    } catch { /* The full draft includes the pose at the last snapshot. */ }
    draftId.current = draft.draftId;
    recovering.current = true;
    checkpoint.current = draft.checkpoint;
    loadUrdfText(content, { filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments });
    onRecoverPose(values ?? {}, joint, draft.checkpoint);
    setDraft(null);
    toast.success("Recovered local URDF draft");
  };

  const discard = async () => {
    try {
      await clearDraft(DRAFT_KEY);
      setDraft(null);
      localStorage.removeItem(POSE_KEY);
    } catch {
      toast.error("Could not discard the URDF draft.");
    }
  };

  return {
    save, ready,
    recovery: draft ? {
      draftId: draft.draftId, label: draft.filename, format: "URDF" as const, savedAt: draft.savedAt,
      onRecover: recover, onDiscard: discard,
    } : undefined,
  };
}
