import { useState } from "react";
import { toast } from "sonner";
import { API_BASE_URL } from "@/shared/config/api";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import type { NativeRobotSource } from "../NativeRobotViewer";
import { useNativeRobotStructureStore } from "../nativeRobotStructure";
import type { TopNavBarProps } from "./types";
import { FileMenu, SaveActions } from "./FileUtilsMenus";
import { menuItemClass } from "./menuStyles";

export function NativeFileMenu({
  source, onSave, onRevert, canRevert,
}: Pick<TopNavBarProps, "onSave" | "onRevert" | "canRevert"> & { source: NativeRobotSource }) {
  const structure = useNativeRobotStructureStore(state => state.structure);
  const jointValues = useNativeRobotStructureStore(state => state.jointValues);
  const jointEdits = useNativeRobotStructureStore(state => state.jointEdits);
  const saveXml = () => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title^="MJCF preview"]');
    frame?.contentWindow?.postMessage({ type: "MJCF_SAVE_XML" }, window.location.origin);
  };
  const handleDownloadPoseState = () => {
    const payload = {
      format: source.format,
      source: {
        label: source.label,
        primaryPath: source.primaryPath,
        url: source.url ?? null,
      },
      jointValues,
      jointEdits,
      savedAt: new Date().toISOString(),
      note: "Native USD preview pose state. The source USD remains unchanged.",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${source.label.replace(/\.[^.]+$/, "") || "robot"}.usdpose.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("USD pose state downloaded.");
  };

  const [saving, setSaving] = useState<"layer" | "usdz" | null>(null);
  const savePose = async (output: "layer" | "usdz") => {
    setSaving(output);
    try {
      const form = new FormData();
      const name = source.primaryPath || decodeURIComponent(new URL(source.url!, location.href).pathname.split("/").pop()!);
      form.append("primary_path", name);
      form.append("joint_values", JSON.stringify(jointValues));
      form.append("joint_edits", JSON.stringify(jointEdits));
      for (const file of source.files) form.append("files", file, file.webkitRelativePath || file.name);
      const imported = !source.files.length && source.url?.match(/\/usd\/imports\/([a-zA-Z0-9-]+)\/source\//);
      if (!source.files.length && !imported) throw new Error("Reopen the source package to export its pose.");
      const response = imported
        ? await fetch(`${API_BASE_URL}/usd/imports/${imported[1]}/pose-layer?output=${output}`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ joint_values: jointValues, joint_edits: jointEdits }),
          })
        : await fetch(`${API_BASE_URL}/usd/pose-layer?output=${output}`, { method: "POST", body: form });
      if (!response.ok) throw new Error((await response.json()).detail || "Could not export the USD pose.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = name.split("/").pop()!.replace(/\.[^.]+$/, "") + (output === "usdz" ? "-posed.usdz" : ".pose.usda");
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export the USD pose.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <FileMenu>
      {source.format === "MJCF" ? (
        <DropdownMenuItem className={menuItemClass} disabled={!structure} onClick={saveXml}>
          Export XML
        </DropdownMenuItem>
      ) : (
        <>
          <DropdownMenuItem className={menuItemClass} disabled={!structure || saving !== null}
            onClick={() => savePose("usdz")} title="Download the current pose and its assets in one USDZ file">
            {saving === "usdz" ? "Exporting…" : "Export USDZ"}
          </DropdownMenuItem>
          <DropdownMenuItem className={menuItemClass} disabled={!structure || saving !== null}
            onClick={() => savePose("layer")} title="Save beside the source USD and reopen their folder">
            {saving === "layer" ? "Saving…" : "Export USD pose layer"}
          </DropdownMenuItem>
          <DropdownMenuItem className={menuItemClass} disabled={!structure} onClick={handleDownloadPoseState}>
            Download pose state
          </DropdownMenuItem>
        </>
      )}
      <SaveActions onSave={onSave} onRevert={onRevert} canRevert={canRevert} disabled={!structure} />
    </FileMenu>
  );
}
