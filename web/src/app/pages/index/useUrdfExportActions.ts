import { useCallback, useRef } from "react";
import { toast } from "sonner";

import { downloadTextDocument } from "@/app/pages/index/useWorldSceneManager";
import { downloadBlobDocument } from "@/app/pages/index/worldSceneManagerHelpers";
import { API_BASE_URL } from "@/shared/config/api";
import { guardedFetch } from "@/shared/lib/backendGuard";
import { assertBackendResponseOk } from "@/shared/lib/backendResponse";
import { useJointStore } from "@/shared/store/useJointStore";
import type { MeshFiles } from "@/shared/types/feature";

type DownloadDocument = (content: string, filename: string, mimeType: string) => void;

type DraftExportContent = {
  canonicalDraftContent?: string | null;
  getBaseExportContent: () => string;
  inertialDraftContent?: string | null;
};

type UseUrdfExportActionsParams = DraftExportContent & {
  downloadDocument?: DownloadDocument;
  meshFiles?: MeshFiles;
  resolvedRobotName?: string | null;
  robotName?: string | null;
};

export const resolveCurrentUrdfExportContent = ({
  canonicalDraftContent,
  getBaseExportContent,
  inertialDraftContent,
}: DraftExportContent): string => {
  if (inertialDraftContent) {
    return inertialDraftContent;
  }
  if (canonicalDraftContent) {
    return canonicalDraftContent;
  }
  return getBaseExportContent();
};

export const resolveUrdfExportFileName = ({
  resolvedRobotName,
  robotName,
}: {
  resolvedRobotName?: string | null;
  robotName?: string | null;
}): string => {
  const safeRobotName =
    (robotName || resolvedRobotName || "robot")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "robot";
  return `${safeRobotName}.urdf`;
};

export const useUrdfExportActions = ({
  canonicalDraftContent,
  downloadDocument = downloadTextDocument,
  getBaseExportContent,
  inertialDraftContent,
  meshFiles,
  resolvedRobotName,
  robotName,
}: UseUrdfExportActionsParams) => {
  const exportingGlb = useRef(false);
  const getResolvedExportUrdfContent = useCallback(
    () =>
      resolveCurrentUrdfExportContent({
        canonicalDraftContent,
        getBaseExportContent,
        inertialDraftContent,
      }),
    [canonicalDraftContent, getBaseExportContent, inertialDraftContent]
  );

  const handleExportCurrentUrdf = useCallback(() => {
    const exportContent = getResolvedExportUrdfContent();
    if (!exportContent) {
      toast.error("No URDF content to export");
      return;
    }

    downloadDocument(
      exportContent,
      resolveUrdfExportFileName({ resolvedRobotName, robotName }),
      "application/xml"
    );
    toast.success("Exported URDF");
  }, [downloadDocument, getResolvedExportUrdfContent, resolvedRobotName, robotName]);

  const exportRobot = useCallback(async (blenderRig: boolean) => {
    if (!meshFiles || exportingGlb.current) return;
    exportingGlb.current = true;
    try {
      const form = new FormData();
      if (blenderRig) form.append("blender_rig", "true");
      form.append("source_urdf", getResolvedExportUrdfContent());
      form.append("joint_values", JSON.stringify(useJointStore.getState().jointValues));
      for (const [path, blob] of Object.entries(meshFiles)) form.append("files", blob, path);
      const label = blenderRig ? "Blender rig" : "GLB";
      const response = await guardedFetch(
        `${API_BASE_URL}/simulators/blender/export-glb`,
        { method: "POST", body: form },
        { requiredBackends: ["core-api"], context: `Export ${label}` }
      );
      await assertBackendResponseOk(response, `Could not export the robot ${label}.`);
      const name = resolveUrdfExportFileName({ resolvedRobotName, robotName });
      downloadBlobDocument(await response.blob(), name.replace(/\.urdf$/, blenderRig ? "-blender.zip" : ".glb"));
      toast.success(blenderRig ? "Unzip and run import_robot.py in Blender" : "Exported GLB");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export the robot.");
    } finally {
      exportingGlb.current = false;
    }
  }, [getResolvedExportUrdfContent, meshFiles, resolvedRobotName, robotName]);

  return {
    handleExportGlb: useCallback(() => exportRobot(false), [exportRobot]),
    handleExportBlenderRig: useCallback(() => exportRobot(true), [exportRobot]),
    getResolvedExportUrdfContent,
    handleExportCurrentUrdf,
  };
};
