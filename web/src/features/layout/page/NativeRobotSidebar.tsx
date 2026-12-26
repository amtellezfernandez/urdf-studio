import type { PointerEvent as ReactPointerEvent } from "react";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";
import { SidebarDock } from "@/features/layout/page/SidebarDock";
import { RightSidebarSurface } from "@/features/layout/page/RightSidebarSurface";
import { SidebarWorldSection } from "@/features/layout/SidebarWorldSection";
import { JointListItem } from "@/features/layout/JointListItem";
import { JointValueRow } from "@/features/layout/JointValueRow";
import { resolveJointValueRange } from "@/features/layout/jointValueRange";
import type { JointLimitInfo } from "@/shared/lib/urdfBrowser";
import { useCameraStore } from "@/shared/store/useCameraStore";
import { useObjectStore } from "@/features/objects";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { ChevronsLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { API_BASE_URL } from "@/shared/config/api";

type NativeRobotSidebarProps = {
  angleUnit: "rad" | "deg";
  source: NativeRobotSource;
  width: number;
  isCollapsed: boolean;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleCollapse: () => void;
};

export const NativeRobotSidebar = ({
  angleUnit,
  source,
  width,
  isCollapsed,
  onResizeStart,
  onToggleCollapse,
}: NativeRobotSidebarProps) => {
  const objectCount = useObjectStore((state) => state.objects.length);
  const cameraCount = useCameraStore((state) => state.cameras.length);
  const structure = useNativeRobotStructureStore((state) => state.structure);
  const selectedPath = useNativeRobotStructureStore((state) => state.selectedPath);
  const hiddenPaths = useNativeRobotStructureStore((state) => state.hiddenPaths);
  const selectPath = useNativeRobotStructureStore((state) => state.selectPath);
  const jointValues = useNativeRobotStructureStore((state) => state.jointValues);
  const setJointValue = useNativeRobotStructureStore((state) => state.setJointValue);
  const resetJointValues = useNativeRobotStructureStore((state) => state.resetJointValues);
  const togglePathVisibility = useNativeRobotStructureStore((state) => state.togglePathVisibility);
  const [tab, setTab] = useState<"joints" | "links" | "hierarchy">("joints");
  const [groupMode, setGroupMode] = useState<"all" | "subgroup">("all");
  const items = useMemo(() => structure?.[tab] ?? [], [structure, tab]);
  const availableJointNames = useMemo(
    () => (tab === "joints" ? items.map((item) => item.name) : []),
    [items, tab]
  );
  const groups = useMemo(() => {
    const grouped = new Map<string, typeof items>();
    items.forEach((item) => {
      const current = grouped.get(item.group) ?? [];
      grouped.set(item.group, [...current, item]);
    });
    return Array.from(grouped.entries());
  }, [items]);
  const selectedJoint = structure?.joints.find((item) => item.path === selectedPath) ?? null;
  useEffect(() => {
    if (source.format !== "MJCF" || !selectedPath) return;
    setTab(selectedJoint ? "joints" : "links");
  }, [selectedJoint, selectedPath, source.format]);
  const selectedJointValue = selectedJoint ? jointValues[selectedJoint.path] ?? 0 : 0;
  const handleDownloadPoseState = () => {
    const payload = {
      format: source.format,
      source: {
        label: source.label,
        primaryPath: source.primaryPath,
        url: source.url ?? null,
      },
      jointValues,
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
      for (const file of source.files) form.append("files", file, file.webkitRelativePath || file.name);
      const imported = !source.files.length && source.url?.match(/\/usd\/imports\/([a-zA-Z0-9-]+)\/source\//);
      if (!source.files.length && !imported) throw new Error("Reopen the source package to export its pose.");
      const response = imported
        ? await fetch(`${API_BASE_URL}/usd/imports/${imported[1]}/pose-layer?output=${output}`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(jointValues),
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

  return <SidebarDock
    side="right"
    sidebarWidth={width}
    isCollapsed={isCollapsed}
    onToggleCollapse={onToggleCollapse}
    onResizeStart={onResizeStart}
    CollapseIcon={ChevronsLeft}
  >
    {!isCollapsed ? (
      <RightSidebarSurface width={width} className="flex flex-col">
        <div className="grid h-full min-h-0 gap-1 p-1">
          <div className="min-h-0 overflow-y-auto rounded-sm border border-border/35 bg-background/40 p-2">
            <div className="mb-3 text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Native {source.format}
            </div>
            <SidebarWorldSection
              cameraCount={cameraCount}
              objectCount={objectCount}
              robot={null}
              setSelectedLink={() => undefined}
            />
            <div className="mt-2 rounded-sm border border-border/25 bg-background/55 p-1">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  {(["joints", "links", "hierarchy"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`rounded px-1.5 py-1 text-[9px] font-semibold uppercase tracking-[0.08em] ${tab === value ? "bg-muted text-foreground" : "text-muted-foreground"}`}
                      onClick={() => setTab(value)}
                    >
                      {value === "hierarchy" ? "Hierarchy" : `${value} (${structure?.[value].length ?? 0})`}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 text-[9px]">
                  {(["all", "subgroup"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={groupMode === value ? "text-foreground" : "text-muted-foreground"}
                      onClick={() => setGroupMode(value)}
                    >
                      {value === "all" ? "All" : "Subgroup"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-1 max-h-[22rem] overflow-y-auto minimal-scrollbar">
                {!structure ? (
                  <div className="p-2 text-[10px] text-muted-foreground">
                    Inspecting {source.format} structure…
                  </div>
                ) : null}
                {structure && items.length === 0 ? (
                  <div className="p-2 text-[10px] text-muted-foreground">
                    No native {source.format} {tab} found.
                  </div>
                ) : null}
                {(groupMode === "all" ? [["All", items] as const] : groups).map(
                  ([group, groupItems]) => (
                    <div key={group} className="mb-1">
                      {groupMode === "subgroup" ? (
                        <div className="px-1 py-1 text-[9px] font-semibold text-muted-foreground">
                          {group}
                        </div>
                      ) : null}
                      {groupItems.map((item) => (
                        tab === "joints" ? (
                          <JointListItem
                            angleUnit={angleUnit}
                            key={item.path}
                            jointName={item.name}
                            jointInfo={{
                              type: item.jointType ?? "fixed",
                              lower: item.lowerLimit ?? null,
                              upper: item.upperLimit ?? null,
                            } satisfies JointLimitInfo}
                            currentValue={jointValues[item.path] ?? 0}
                            onValueChange={(value) => setJointValue(item.path, value)}
                            onClick={() => selectPath(item.path)}
                            isSelected={selectedPath === item.path}
                            availableJoints={availableJointNames}
                            isVisible={!hiddenPaths.has(item.path)}
                            onVisibilityToggle={() => togglePathVisibility(item.path)}
                            compact
                          />
                        ) : (
                          <div
                            key={item.path}
                            className={`flex items-center gap-1 rounded px-1 py-0.5 text-[10px] ${selectedPath === item.path ? "bg-primary/15 text-foreground" : "text-muted-foreground"}`}
                          >
                            <button
                              type="button"
                              className="min-w-0 flex-1 truncate text-left hover:text-foreground"
                              title={item.path}
                              onClick={() => selectPath(item.path)}
                            >
                              {item.name}
                            </button>
                            <button
                              type="button"
                              className="shrink-0 text-[9px] hover:text-foreground"
                              aria-label={`${hiddenPaths.has(item.path) ? "Show" : "Hide"} ${item.name}`}
                              onClick={() => togglePathVisibility(item.path)}
                            >
                              {hiddenPaths.has(item.path) ? "○" : "●"}
                            </button>
                          </div>
                        )
                      ))}
                    </div>
                  )
                )}
              </div>
            </div>
            {selectedJoint && selectedJoint.jointType !== "fixed" ? (
              <div className="mt-2 rounded-sm border border-primary/30 bg-primary/5 p-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-foreground">{selectedJoint.name}</span>
                  <div className="flex items-center gap-2">
                    {source.format === "USD" && <span className="text-muted-foreground">
                      {selectedJoint.jointType === "revolute" ? `${(selectedJointValue * 180 / Math.PI).toFixed(1)}°` : `${selectedJointValue.toFixed(3)} m`}
                    </span>}
                    <button
                      type="button"
                      className="text-[9px] text-muted-foreground hover:text-foreground"
                      onClick={resetJointValues}
                    >
                      Reset
                    </button>
                  </div>
                </div>
                {source.format === "MJCF" ? (
                  <JointValueRow
                    jointName={selectedJoint.name}
                    jointType={selectedJoint.jointType ?? "revolute"}
                    angleUnit={angleUnit}
                    value={selectedJointValue}
                    range={resolveJointValueRange({
                      jointName: selectedJoint.name,
                      currentValue: selectedJointValue,
                      jointInfo: {
                        type: selectedJoint.jointType ?? "revolute",
                        lower: selectedJoint.lowerLimit ?? null,
                        upper: selectedJoint.upperLimit ?? null,
                      },
                    })}
                    onValueChange={value => setJointValue(selectedJoint.path, value)}
                  />
                ) : <input
                  type="range"
                  min={selectedJoint.lowerLimit ?? -1}
                  max={selectedJoint.upperLimit ?? 1}
                  step={selectedJoint.jointType === "revolute" ? 0.01 : 0.001}
                  value={selectedJointValue}
                  className="mt-2 w-full accent-primary"
                  aria-label={`Move ${selectedJoint.name}`}
                  onChange={(event) => setJointValue(selectedJoint.path, Number(event.target.value))}
                />}
                <div className="mt-1 truncate text-[9px] text-muted-foreground" title={selectedJoint.path}>
                  {selectedJoint.body1Path ?? "Child body not identified"}
                </div>
              </div>
            ) : null}
            {source.format === "USD" ? (
              <div className="mb-2 flex flex-wrap gap-1">
                <button type="button" className="rounded border px-3 py-2 text-xs"
                  disabled={!structure || saving !== null} onClick={() => savePose("usdz")}
                  title="Download the current pose and its assets in one USDZ file">
                  {saving === "usdz" ? "Exporting…" : "Export USDZ"}
                </button>
                <button type="button" className="rounded border px-3 py-2 text-xs"
                  disabled={!structure || saving !== null} onClick={() => savePose("layer")}
                  title="Save beside the source USD and reopen their folder">
                  {saving === "layer" ? "Saving…" : "Save USD pose layer"}
                </button>
              </div>
            ) : null}
            {source.format === "USD" ? (
              <button
                type="button"
                className="mb-3 rounded-md border border-border/60 bg-background/55 px-3 py-2 text-left text-xs text-foreground hover:bg-muted/60"
                onClick={handleDownloadPoseState}
              >
                <div className="font-medium">Download pose state</div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  Saves the current native USD joint positions without changing the source USD.
                </div>
              </button>
            ) : null}
          </div>
        </div>
      </RightSidebarSurface>
    ) : null}
  </SidebarDock>;
};
