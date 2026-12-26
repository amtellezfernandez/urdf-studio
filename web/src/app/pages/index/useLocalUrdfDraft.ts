import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { clearDraft, readDraft, storeDraft } from "@/app/pages/index/robotDraftStorage";
import type { LoadUrdfTextOptions } from "@/features/urdf/loader/urdfLoaderTypes";

const DRAFT_KEY = "local-urdf";
const SAVE_DELAY_MS = 600;

type LocalUrdfDraft = LoadUrdfTextOptions & {
  content: string;
  filename: string;
  savedAt: string;
};

type LocalUrdfDraftParams = LoadUrdfTextOptions & {
  enabled: boolean;
  hasEnteredWorkspace: boolean;
  content: string;
  loadUrdfText: (content: string, options: LoadUrdfTextOptions) => void;
};

export function useLocalUrdfDraft({
  enabled, hasEnteredWorkspace, content, filename, activePath, basePath,
  meshFiles, packageRoots, urdfDocuments, loadUrdfText,
}: LocalUrdfDraftParams) {
  const [draft, setDraft] = useState<LocalUrdfDraft | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (hasEnteredWorkspace) {
      setDraft(null);
      return;
    }
    let cancelled = false;
    void readDraft<LocalUrdfDraft>(DRAFT_KEY).then((saved) => {
      if (!cancelled && saved?.content?.trim()) setDraft(saved);
    });
    return () => { cancelled = true; };
  }, [hasEnteredWorkspace]);

  const save = useCallback(async (urdf: string) => {
    if (!enabled || !filename || !urdf.trim()) return;
    window.clearTimeout(timer.current);
    // Keep the text, original path and all mesh aliases in a single transaction.
    await storeDraft(DRAFT_KEY, {
      content: urdf, filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments,
      savedAt: new Date().toISOString(),
    });
  }, [enabled, filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments]);

  useEffect(() => {
    if (!enabled || !content.trim()) return;
    const flush = () => {
      void save(content).catch(() => toast.error("Could not save the URDF draft in browser storage."));
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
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
    loadUrdfText(content, { filename, activePath, basePath, meshFiles, packageRoots, urdfDocuments });
    setDraft(null);
    toast.success("Recovered local URDF draft");
  };

  const discard = async () => {
    try {
      await clearDraft(DRAFT_KEY);
      setDraft(null);
    } catch {
      toast.error("Could not discard the URDF draft.");
    }
  };

  return {
    save,
    recovery: draft ? {
      label: draft.filename, format: "URDF" as const, savedAt: draft.savedAt,
      onRecover: recover, onDiscard: discard,
    } : undefined,
  };
}
