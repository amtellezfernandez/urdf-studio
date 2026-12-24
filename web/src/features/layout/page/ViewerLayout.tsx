import { Suspense, type ReactNode } from "react";
import type { RobotMirrorSymmetryCheck } from "@/features/layout/page/robotMirrorSymmetry";
import type { RepeatedInertiaSymmetryChain } from "@/features/layout/page/repeatedInertiaSymmetry";
import type { RepeatedInertiaSymmetryCenterMode } from "@/features/layout/page/repeatedInertiaSymmetryCenterMode";
import type {
  InertialVisualizationSettings,
  MeshFiles,
  UrdfViewMode,
} from "@/shared/types/feature";
import type { URDFRobot } from "urdf-loader";
import type { Box3 } from "three";
import type { JointAxisMap, JointLimits } from "@/shared/lib/urdfBrowser";
import type { UrdfAnalysis } from "@/shared/lib/urdfCore";
import type { CollisionVisibility } from "@/features/urdf/editor/LinkEditor";
import type { AssemblySecondaryModel } from "@/features/assembly/types";
import type { WorkspaceMode } from "@/features/workspace/types";
import { ViewerHost } from "@/features/layout/page/ViewerHost";
import { WorkspaceViewerContent } from "@/features/layout/page/WorkspaceViewerContent";
import { toViewer3DProps } from "@/features/layout/page/viewer3DProps";
import { lazyNamedComponent } from "@/features/layout/page/workspacePanelsHelpers";
import { resolveViewerLayoutMainStyle } from "@/features/layout/page/viewerLayoutHelpers";
import type { Viewer3DProps } from "@/features/viewer/Viewer3D";
import type { IkAppliedMetadata } from "@/features/viewer/useIkSolver";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";

const URDFComparison = lazyNamedComponent(
  () => import("@/features/urdf/editor/URDFComparison"),
  "URDFComparison"
);
type ViewerLayoutProps = {
  workspaceMode: WorkspaceMode;
  assemblyIssueReportUrl?: string;
  assemblyPrimaryModel?: { id: string; name: string };
  assemblyContactPairCount: number;
  isSidebarCollapsed: boolean;
  isRightSidebarCollapsed: boolean;
  sidebarWidth: number;
  rightSidebarWidth: number;
  showUrdfEditor: boolean;
  urdfEditorSplitView: boolean;
  urdfContentVersion: number;
  urdfFile: File | null;
  assemblySecondaryModels: AssemblySecondaryModel[];
  urdfBasePath?: string;
  packageRoots?: Record<string, string[]>;
  urdfAnalysis: UrdfAnalysis | null;
  meshFiles: MeshFiles;
  hoveredJoint: string | null;
  hoveredLink: string | null;
  selectedJoint: string | null;
  selectedLink: string | null;
  jointValues: Record<string, number>;
  jointLimits: JointLimits;
  jointAxes: JointAxisMap;
  collisionVisibility: CollisionVisibility;
  rotationPlaneVisible: boolean;
  collisionsVisible: boolean;
  collisionSimplifyLinks: string[];
  collisionMergedLinks: string[];
  inertialVisualization: InertialVisualizationSettings;
  simulationPrepPanelOpen?: boolean;
  simulationPrepResetPoseRequestKey?: string | null;
  simulationPrepRobotMirrorVisualization?: RobotMirrorSymmetryCheck | null;
  simulationPrepRobotMirrorDeemphasizedLinkNames?: string[] | null;
  simulationPrepSymmetryVisualization?: RepeatedInertiaSymmetryChain | null;
  simulationPrepSymmetryOverlayCenterMode?: RepeatedInertiaSymmetryCenterMode;
  originalUrdfContent: string;
  vizUrdfContent: string;
  urdfViewMode: UrdfViewMode;
  endEffectorLink: string | null;
  setUrdfEditorSplitView: (split: boolean) => void;
  setUrdfViewMode: (mode: UrdfViewMode) => void;
  setShowUrdfEditor: (show: boolean) => void;
  setIsPlaying: (isPlaying: boolean) => void;
  setHasAnimationFrames: (hasFrames: boolean) => void;
  handleFrameChange: (frame: number, total: number) => void;
  setRobotBoundingBox: (box: Box3 | null) => void;
  setRobot: (robot: URDFRobot | null) => void;
  handleIkApplied: (
    values: Record<string, number>,
    metadata: IkAppliedMetadata,
  ) => void;
  ikDragSuppressed?: boolean;
  setSelectedJoint: (joint: string | null) => void;
  setSelectedLink: (link: string | null) => void;
  setHoveredJoint: (joint: string | null) => void;
  setHoveredLink: (link: string | null) => void;
  handleJointChange: (jointName: string, value: number) => void;
  handleRobotJointsLoaded: (jointNames: string[], jointValues: Record<string, number>) => Record<string, number> | void;
  handleVizUrdfChange: (content: string) => void;
  updateUrdfFile: (content: string) => void;
  getExportUrdfContent: () => string;
  thumbnailMode?: boolean;
  onFixMissingMeshRefs?: () => void;
  onObjectSelect?: Viewer3DProps["onObjectSelect"];
  onInertiaReliabilityChange?: Viewer3DProps["onInertiaReliabilityChange"];
  enableObjectActionsInReadOnly?: boolean;
  motionDock?: ReactNode;
  nativeRobotSource?: NativeRobotSource | null;
};

export const ViewerLayout = ({
  workspaceMode,
  assemblyIssueReportUrl,
  assemblyPrimaryModel,
  assemblyContactPairCount,
  isSidebarCollapsed,
  isRightSidebarCollapsed,
  sidebarWidth,
  rightSidebarWidth,
  showUrdfEditor,
  urdfEditorSplitView,
  urdfContentVersion,
  urdfFile,
  assemblySecondaryModels,
  urdfBasePath,
  packageRoots,
  urdfAnalysis,
  meshFiles,
  hoveredJoint,
  hoveredLink,
  selectedJoint,
  selectedLink,
  jointValues,
  jointLimits,
  jointAxes,
  collisionVisibility,
  rotationPlaneVisible,
  collisionsVisible,
  collisionSimplifyLinks,
  collisionMergedLinks,
  inertialVisualization,
  simulationPrepPanelOpen = false,
  simulationPrepResetPoseRequestKey = null,
  simulationPrepRobotMirrorVisualization = null,
  simulationPrepRobotMirrorDeemphasizedLinkNames = null,
  simulationPrepSymmetryVisualization = null,
  simulationPrepSymmetryOverlayCenterMode = "robot-center",
  originalUrdfContent,
  vizUrdfContent,
  urdfViewMode,
  endEffectorLink,
  setUrdfEditorSplitView,
  setUrdfViewMode,
  setShowUrdfEditor,
  setIsPlaying,
  setHasAnimationFrames,
  handleFrameChange,
  setRobotBoundingBox,
  setRobot,
  handleIkApplied,
  ikDragSuppressed = false,
  setSelectedJoint,
  setSelectedLink,
  setHoveredJoint,
  setHoveredLink,
  handleJointChange,
  handleRobotJointsLoaded,
  handleVizUrdfChange,
  updateUrdfFile,
  getExportUrdfContent,
  onObjectSelect,
  onInertiaReliabilityChange,
  enableObjectActionsInReadOnly = false,
  thumbnailMode = false,
  onFixMissingMeshRefs,
  motionDock,
  nativeRobotSource = null,
}: ViewerLayoutProps) => {
  const viewerKey = `urdf-${urdfContentVersion}`;
  const viewerProps = toViewer3DProps({
    workspaceMode,
    assemblyPrimaryModel,
    urdfFile,
    assemblySecondaryModels,
    urdfBasePath,
    packageRoots,
    urdfAnalysis,
    meshFiles,
    hoveredJoint,
    hoveredLink,
    selectedJoint,
    selectedLink,
    jointValues,
    jointLimits,
    jointAxes,
    collisionVisibility,
    collisionsVisible,
    collisionSimplifyLinks,
    collisionMergedLinks,
    rotationPlaneVisible,
    inertialVisualization,
    simulationPrepPanelOpen,
    simulationPrepResetPoseRequestKey,
    simulationPrepRobotMirrorVisualization,
    simulationPrepRobotMirrorDeemphasizedLinkNames,
    simulationPrepSymmetryVisualization,
    simulationPrepSymmetryOverlayCenterMode,
    setSelectedJoint,
    setSelectedLink,
    setHoveredJoint,
    setHoveredLink,
    handleJointChange,
    handleRobotJointsLoaded,
    setIsPlaying,
    setHasAnimationFrames,
    handleFrameChange,
    setRobotBoundingBox,
    setRobot,
    endEffectorLink,
    handleIkApplied,
    ikDragSuppressed,
    vizUrdfContent,
    updateUrdfFile,
    onObjectSelect,
    onInertiaReliabilityChange,
    enableObjectActionsInReadOnly,
    thumbnailMode,
    preferStudioRuntime: true,
  });
  const viewerLayoutMainStyle = resolveViewerLayoutMainStyle({
    isRightSidebarCollapsed,
    isSidebarCollapsed,
    rightSidebarWidth,
    sidebarWidth,
  });
  const primaryRobotName = urdfFile
    ? urdfFile.name.replace(/^viz-/, "")
    : "No primary robot";
  const viewerFallbackClassName = thumbnailMode
    ? "h-full w-full bg-transparent"
    : "h-full w-full bg-background";

  if (thumbnailMode) {
    return (
      <main className="h-screen w-screen overflow-hidden bg-transparent">
        <ViewerHost
          viewerKey={viewerKey}
          viewerProps={viewerProps}
          nativeRobotSource={nativeRobotSource}
          fallbackClassName={viewerFallbackClassName}
        />
      </main>
    );
  }

  return (
    <main
      className="flex-1 flex flex-col overflow-hidden bg-background transition-[margin-left,margin-right] duration-200 ease-out"
      style={viewerLayoutMainStyle}
    >
      <div className="flex-1 min-h-0 relative">
        {showUrdfEditor ? (
          <div className="flex flex-col h-full">
            <div className="flex-1 min-h-0 border-b border-border/20">
              <ViewerHost
                viewerKey={viewerKey}
                viewerProps={viewerProps}
                nativeRobotSource={nativeRobotSource}
                fallbackClassName={viewerFallbackClassName}
              />
            </div>
            <div className="flex-1 min-h-0">
              <Suspense fallback={<div className="h-full w-full bg-background" />}>
                <URDFComparison
                  originalUrdf={originalUrdfContent}
                  vizUrdf={vizUrdfContent}
                  isOpen={true}
                  onClose={() => setShowUrdfEditor(false)}
                  onVizUrdfChange={handleVizUrdfChange}
                  getExportUrdf={getExportUrdfContent}
                  meshFiles={meshFiles}
                  urdfBasePath={urdfBasePath}
                  packageRoots={packageRoots}
                  onFixMissingMeshRefs={onFixMissingMeshRefs}
                  inline={true}
                  splitView={urdfEditorSplitView}
                  onSplitViewToggle={setUrdfEditorSplitView}
                  selectedView={urdfViewMode}
                  onSelectedViewChange={setUrdfViewMode}
                />
              </Suspense>
            </div>
          </div>
        ) : (
          <WorkspaceViewerContent
            workspaceMode={workspaceMode}
            viewerKey={viewerKey}
            viewerProps={viewerProps}
            nativeRobotSource={nativeRobotSource}
            assemblyIssueReportUrl={assemblyIssueReportUrl}
            assemblyContactPairCount={assemblyContactPairCount}
            assemblySecondaryModelsCount={assemblySecondaryModels.length}
            primaryRobotName={primaryRobotName}
            jointLimits={jointLimits}
          />
        )}
      </div>
      {motionDock}
    </main>
  );
};
