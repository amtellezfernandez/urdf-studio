import type { PointerEvent as ReactPointerEvent } from "react";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";
import { SidebarDock } from "@/features/layout/page/SidebarDock";
import { RightSidebarSurface } from "@/features/layout/page/RightSidebarSurface";
import { SidebarWorldSection } from "@/features/layout/SidebarWorldSection";
import { JointListItem } from "@/features/layout/JointListItem";
import { SidebarEditorHeader, jointEditorTitle } from "@/features/layout/SidebarEditorHeader";
import { JOINT_LIST_SIDEBAR_PARAMS } from "@/features/layout/jointListSidebarParams";
import { BlenderPropertyRow } from "@/shared/ui/blender-panel";
import { Vector3Inputs } from "@/features/urdf/editor/link-editor/Vector3Inputs";
import { JointControl } from "@/features/layout/JointControl";
import type { JointLimitInfo } from "@/shared/lib/urdfBrowser";
import { useCameraStore } from "@/shared/store/useCameraStore";
import { useObjectStore } from "@/features/objects";
import { useNativeRobotStructureStore, type NativeRobotStructureItem } from "@/features/layout/page/nativeRobotStructure";
import { ChevronsLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

const jointInfo = (item: NativeRobotStructureItem): JointLimitInfo & { effort?: number | null } => ({
  type: item.jointType ?? "fixed",
  lower: item.lowerLimit ?? null,
  upper: item.upperLimit ?? null,
  velocity: item.velocity,
  effort: item.effort,
});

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
  const editJoint = useNativeRobotStructureStore(state => state.editJoint);
  const bodyName = (path?: string | null) => structure?.links.find(link => link.path === path)?.name ?? path;
  const pivot = selectedJoint?.pivot;
  const selectedJointValue = selectedJoint ? jointValues[selectedJoint.path] ?? 0 : 0;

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
        <div
          className="grid h-full min-h-0 grid-cols-1 gap-1 p-1"
          style={{ gridTemplateRows: selectedJoint ? "minmax(0, 1fr) fit-content(55%)" : "minmax(0, 1fr)" }}
        >
          <div className={JOINT_LIST_SIDEBAR_PARAMS.classNames.sidebarSection}>
            <div className="max-h-[55%] shrink-0 overflow-y-auto p-1 minimal-scrollbar">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                Native {source.format}
              </div>
              <SidebarWorldSection
                cameraCount={cameraCount}
                objectCount={objectCount}
                robot={null}
                setSelectedLink={() => undefined}
              />
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-0.5 whitespace-nowrap">
                  {(["joints", "links", "hierarchy"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`rounded px-1 py-1 text-[9px] font-semibold uppercase ${tab === value ? "bg-muted text-foreground" : "text-muted-foreground"}`}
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
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1 minimal-scrollbar">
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
                          showMotionMetrics={item.velocity != null || item.effort != null}
                          effortLimit={item.effort}
                          key={item.path}
                          jointName={item.name}
                          jointInfo={jointInfo(item)}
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
          {selectedJoint && (
            <div className={JOINT_LIST_SIDEBAR_PARAMS.classNames.sidebarSection}>
              <SidebarEditorHeader title={jointEditorTitle(selectedJoint.name)} onClose={() => selectPath(null)} />
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1 blender-scrollbar [scrollbar-gutter:stable]">
                <JointControl
                  key={selectedJoint.path}
                  jointName={selectedJoint.name}
                  dragHistory={{ store: useNativeRobotStructureStore, path: selectedJoint.path }}
                  jointInfo={jointInfo(selectedJoint)}
                  jointAxis={selectedJoint.axis ? { xyz: selectedJoint.axis } : undefined}
                  angleUnit={angleUnit}
                  currentValue={selectedJointValue}
                  alwaysExpanded
                  hideValueDisplay
                  cardinalAxesOnly={source.format === "USD"}
                  onValueChange={value => setJointValue(selectedJoint.path, value)}
                  onVelocityChange={selectedJoint.jointType !== "fixed" ? velocity => editJoint(selectedJoint.path, { velocity }) : undefined}
                  onEffortChange={selectedJoint.jointType !== "fixed" ? effort => editJoint(selectedJoint.path, { effort }) : undefined}
                  onAxisChange={(_, axis) => {
                    const length = Math.hypot(...axis);
                    if (length > 0) editJoint(selectedJoint.path, { axis: [axis[0] / length, axis[1] / length, axis[2] / length] });
                  }}
                  onLimitsChange={(lower, upper) => {
                    if (lower == null || upper == null || !Number.isFinite(lower) ||
                        !Number.isFinite(upper) || lower >= upper) {
                      toast.error("Enter a finite minimum below the maximum.");
                      return;
                    }
                    editJoint(selectedJoint.path, {
                      lowerLimit: lower,
                      upperLimit: upper,
                    });
                  }}
                />
                {pivot && (
                  <BlenderPropertyRow label="Pivot XYZ" labelWidth="w-12" className="px-2.5">
                    <Vector3Inputs
                      values={pivot}
                      ariaLabels={["Pivot X", "Pivot Y", "Pivot Z"]}
                      className="flex-wrap"
                      inputClassName="min-w-0 flex-[1_1_48px]"
                      onChange={(index, value) => {
                        const next: typeof pivot = [...pivot];
                        next[index] = value;
                        editJoint(selectedJoint.path, { pivot: next });
                      }}
                    />
                  </BlenderPropertyRow>
                )}
                <div className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10px] text-muted-foreground">
                  <span className="truncate" title={selectedJoint.path}>
                    {bodyName(selectedJoint.body0Path ?? selectedJoint.parentPath)} → {bodyName(selectedJoint.body1Path)}
                  </span>
                  <button type="button" className="shrink-0 hover:text-foreground" onClick={resetJointValues}>
                    Reset Pose
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </RightSidebarSurface>
    ) : null}
  </SidebarDock>;
};
