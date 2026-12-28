import { draftToResume, rememberHome } from "./index/robotDraftStorage";
import { LoadingScreen } from "@/features/layout/page/LoadingScreen";
import { saveConvertedUrdf, useNativeRobotDraft, type ConvertedUrdf } from "@/app/pages/index/useNativeRobotDraft";
import { useLocalUrdfDraft, type UrdfCheckpoint } from "@/app/pages/index/useLocalUrdfDraft";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import { base64ToBlob } from "@/shared/lib/blobEncoding";
import { useJointStore } from "@/shared/store/useJointStore";
import { convertCompiledMJCFToURDF, remapJointPose } from "@/shared/lib/urdfBrowser";
import { resolveDraftId } from "@/app/pages/index/draftIdentity";
import { useState, useCallback, useMemo, startTransition, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { API_BASE_URL } from "@/shared/config/api";
import { useCameraStore } from "@/shared/store/useCameraStore";
import {
  autoComputeCameraPoseDefault,
  remapCameraPoseBetweenParentLinks,
  remapCameraPoseToParentJointFrame,
  resolveCameraParentLinkNameFromJoint,
  resolveCameraParentJointNameFromLink,
  useCameraPanels,
} from "@/features/camera";
import { normalizeCameraIntrinsics } from "@/shared/lib/cameraIntrinsics";
import type { URDFRobot } from "urdf-loader";
import { useUrdfEditHandlers } from "@/features/layout/page/useUrdfEditHandlers";
import { useUrdfUtilityHandlers } from "@/features/layout/page/useUrdfUtilityHandlers";
import { useUrdfMaterialHandlers } from "@/features/layout/page/useUrdfMaterialHandlers";
import { PageLayout, type PageLayoutProps } from "@/features/layout/page/PageLayout";
import type { IkAppliedMetadata } from "@/features/viewer/useIkSolver";
import type { AngleUnit, RotationAxis, UrdfViewMode } from "@/shared/types/feature";
import { useUrdfLoader } from "@/features/urdf/loader/useUrdfLoader";
import { useUrdfSelection } from "@/features/urdf/selection";
import { useUrdfViewer } from "@/features/urdf/viewer";
import { useObjectCreatorStore, useObjectStore } from "@/features/objects";
import { useLayout } from "@/features/layout";
import { useThemeAndGPUMode } from "@/features/theme";
import { useWorkspaceController } from "@/features/workspace/useWorkspaceController";
import { FEATURE_GATES } from "@/shared/config/featureGates";
import { DEMO_MODE } from "@/shared/config/demo";
import { useViewerPlaybackStore } from "@/shared/store/useViewerPlaybackStore";
import { useGitHubSourceStore } from "@/shared/store/useGitHubSourceStore";
import { useAssemblyStore } from "@/features/assembly/store/useAssemblyStore";
import { useAssemblyPlacementStore } from "@/features/assembly/store/useAssemblyPlacementStore";
import { useIkConfigSync } from "@/features/ik/useIkConfigSync";
import { useIkdRuntimeAuto } from "@/features/ik/useIkdRuntimeAuto";
import { useIkRegistrySync } from "@/features/ik/useIkRegistrySync";
import { useIkSolverStore } from "@/features/ik/useIkSolverStore";
import { isWorldHubConfigured } from "@/shared/config/worldHub";
import { parseRobotNameFromUrdf } from "@/app/pages/index/indexPageHelpers";
import { useIndexPageParams } from "@/app/pages/index/useIndexPageParams";
import { useAssemblyWorkspaceState } from "@/app/pages/index/useAssemblyWorkspaceState";
import { useAssemblyActions } from "@/app/pages/index/useAssemblyActions";
import { useDraftPreviewActions } from "@/app/pages/index/useDraftPreviewActions";
import { useDraftSessionInvalidation } from "@/app/pages/index/useDraftSessionInvalidation";
import { useWorldSceneManager } from "@/app/pages/index/useWorldSceneManager";
import { useCameraRuntimeOrchestration } from "@/app/pages/index/useCameraRuntimeOrchestration";
import type { DemoManifestPreferencesLoad } from "@/app/pages/index/useDemoMotionFlow";
import { useIluSessionBridge } from "@/app/pages/index/useIluSessionBridge";
import { useIluAssemblyBridge } from "@/app/pages/index/useIluAssemblyBridge";
import { useIndexPageLayoutProps } from "@/app/pages/index/useIndexPageLayoutProps";
import { useIndexViewerProps } from "@/app/pages/index/useIndexViewerProps";
import { resolveViewerDraftPreview } from "@/app/pages/index/viewerDraftPreview";
import { useWorkspaceTransferLauncher } from "@/app/pages/index/useWorkspaceTransferLauncher";
import { useCameraExportActions } from "@/app/pages/index/useCameraExportActions";
import { useUrdfExportActions } from "@/app/pages/index/useUrdfExportActions";
import { CoreFolderUploadScreen } from "@/app/pages/index/CoreFolderUploadScreen";
import { IndexWorldDialogs } from "@/app/pages/index/IndexWorldDialogs";
import { useWaypointRecorder } from "@/features/scenarios/useWaypointRecorder";
import { MotionDock } from "@/features/scenarios/MotionDock";
import { useIndexSourceLoaders } from "@/app/pages/index/useIndexSourceLoaders";
import {
  buildCollisionMeshStats,
  buildInertialIssues,
  buildMeshRootHints,
  hasLoadReviewAttention,
} from "@/app/pages/index/loadReviewDerivations";
import { useLoadReviewPanelController } from "@/app/pages/index/useLoadReviewPanelController";
import { useSimulationPrepViewerHighlights } from "@/app/pages/index/useSimulationPrepViewerHighlights";
import { useSimulationPrepPreflight } from "@/app/pages/index/useSimulationPrepPreflight";
import { useSimulationPrepPhysicsActions } from "@/app/pages/index/useSimulationPrepPhysicsActions";
import { useRobotMirrorSelectionController } from "@/app/pages/index/useRobotMirrorSelectionController";
import {
  buildMeshFilesCacheKey,
  buildPackageRootsCacheKey,
  formatSignedAxisLabel,
  useInitialCollaborationSession,
  useRepeatedInertiaSymmetryLinkCentersLocal,
  useStudioIssueReportUrl,
} from "@/app/pages/index/indexPageRuntimeHelpers";
import {
  buildBakeDraftFingerprint,
  buildCanonicalDraftFingerprint,
  buildOrientationReviewState,
  buildPhysicsDraftFingerprint,
} from "@/app/pages/index/simulationPrepDerivations";
import {
  createDefaultInertialVisualizationSettings,
  buildRepeatedInertiaSymmetryVisualizationFamilyScopeKey,
  collectRepeatedInertiaSymmetryFamilyLinkNames,
  mergeDisplayedRepeatedInertiaSymmetryChains,
} from "@/features/layout/page/simulationPrepViewerState";
import { IndexModeGate } from "@/app/pages/index/IndexModeGate";
import { useIluCalibrationFocus } from "@/app/pages/index/useIluCalibrationFocus";
import { getWorkspaceModeUiPolicy } from "@/features/layout/page/workspaceModeUi";
import { useUrdfCollaboration } from "@/features/collaboration/useUrdfCollaboration";
import { useCollaborationInviteActions } from "@/app/pages/index/useCollaborationInviteActions";
import type { RobotFrameLintResult } from "@/features/urdf/lint/robotFrameLinter";
import {
  buildUrdfBakePreviewStats,
  type UrdfBakePreviewSession,
} from "@/features/urdf/bake/virtualBake";
import {
  buildInertialAuditSummary,
  buildInertialMassDeltaSummary,
  buildInertialSynthesisSummary,
  type InertialMassDeltaSummary,
} from "@/features/urdf/inertia/inertialSynthesis";
import {
  buildSimulationPrepUpdateToastPlan,
  buildPhysicsDraftSummaryText,
  buildPhysicsIssueSummary,
  buildSimulationPrepStatus,
  resolveSimulationPrepPhysicsSourceContent,
} from "@/features/layout/page/simulationPrepState";
import { buildRepeatedInertiaDiagnostics } from "@/features/layout/page/repeatedInertiaDiagnostics";
import { buildRepeatedInertiaSymmetryChains } from "@/features/layout/page/repeatedInertiaSymmetry";
import { buildRobotMirrorSymmetryCheck } from "@/features/layout/page/robotMirrorSymmetry";
import { buildRobotMirrorSelectionLinks } from "@/features/layout/page/robotMirrorSymmetrySelection";
import type { InertiaReliabilityEntry } from "@/features/viewer/InertialVisualization";
import { useSimulationPrepVisualizationController } from "@/app/pages/index/useSimulationPrepVisualizationController";
import {
  useSimulationPrepReviewState,
  type SimulationPrepAcceptedUrdfReviewState,
} from "@/app/pages/index/useSimulationPrepReviewState";
import { useSimulationPrepRepairActions } from "@/app/pages/index/useSimulationPrepRepairActions";
import type { NativeRobotFormat, NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";

const HUGGING_FACE_PACKAGE_SUFFIXES = /\.(usd|usda|usdc|usdz|png|jpg|jpeg|webp|exr|hdr|tiff|tga|bmp|obj|mtl|stl|ply|fbx|dae|gltf|glb|bin|ktx2|basis|dds|vdb|material|materialx|json|xml|wav|mp3|ogg)$/i;
const MAX_HUGGING_FACE_PACKAGE_FILES = 512;
const MAX_HUGGING_FACE_PACKAGE_BYTES = 512 * 1024 * 1024;
const MAX_HUGGING_FACE_PACKAGE_FILE_BYTES = 256 * 1024 * 1024;
const normalizeRemoteSourceUrl = (sourceUrl: string): string =>
  sourceUrl.trim().split("\\_").join("_");

const loadPinnedHuggingFaceUsdPackage = async (sourceUrl: string): Promise<NativeRobotSource> => {
  const parsed = new URL(normalizeRemoteSourceUrl(sourceUrl));
  const parts = parsed.pathname.split("/").filter(Boolean);
  const dataset = `${parts[1]}/${parts[2]}`;
  const revision = parts[4];
  const rootPath = parts.slice(5, -1).join("/");
  const primaryPath = parts[parts.length - 1];
  const treeUrl = `https://huggingface.co/api/datasets/${dataset}/tree/${revision}/${rootPath}?recursive=true`;
  const treeResponse = await fetch(treeUrl);
  if (!treeResponse.ok) throw new Error(`Hugging Face asset listing failed (HTTP ${treeResponse.status})`);
  const tree = (await treeResponse.json()) as Array<{ type: string; path: string; size?: number }>;
  const packageFiles = tree.filter(
    (entry) => entry.type === "file" && HUGGING_FACE_PACKAGE_SUFFIXES.test(entry.path)
  );
  if (packageFiles.length > MAX_HUGGING_FACE_PACKAGE_FILES) {
    throw new Error(`Hugging Face package is too large (${packageFiles.length} files; limit ${MAX_HUGGING_FACE_PACKAGE_FILES}).`);
  }
  const knownBytes = packageFiles.reduce((total, entry) => total + (entry.size || 0), 0);
  if (knownBytes > MAX_HUGGING_FACE_PACKAGE_BYTES) {
    throw new Error("Hugging Face package is too large (limit 512 MB).");
  }
  const primaryEntry = packageFiles.find((entry) => entry.path === parts.slice(5).join("/"));
  if (!primaryEntry) {
    throw new Error("The pinned Hugging Face package does not contain the selected USD file.");
  }
  let downloadedBytes = 0;
  const files: File[] = [];
  for (const entry of packageFiles) {
      const fileUrl = `https://huggingface.co/datasets/${dataset}/resolve/${revision}/${entry.path}`;
      const response = await fetch(fileUrl);
      if (!response.ok) throw new Error(`Failed to fetch Hugging Face asset ${entry.path}`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_HUGGING_FACE_PACKAGE_FILE_BYTES ||
        downloadedBytes + bytes.byteLength > MAX_HUGGING_FACE_PACKAGE_BYTES) {
        throw new Error("Hugging Face package exceeds the 512 MB local preview limit.");
      }
      downloadedBytes += bytes.byteLength;
      const relativePath = entry.path.startsWith(`${rootPath}/`)
        ? entry.path.slice(rootPath.length + 1)
        : entry.path;
      const file = new File([bytes], relativePath);
      Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
      files.push(file);
  }
  return {
    format: "USD",
    files,
    primaryPath: primaryEntry.path.startsWith(rootPath + "/") ? primaryEntry.path.slice(rootPath.length + 1) : primaryEntry.path,
    label: primaryPath,
  };
};

const Index = () => {
  const navigate = useNavigate();
  useIkConfigSync({ enabled: FEATURE_GATES.ikRemoteSolve.enabled });
  useIkRegistrySync({ enabled: FEATURE_GATES.ikRemoteSolve.enabled });
  const selectedIkSolverId = useIkSolverStore((state) => state.selectedSolverId);
  useIkdRuntimeAuto({ selectedSolverId: selectedIkSolverId });
  const { gpuMode, setGPUMode } = useThemeAndGPUMode();
  const workspaceController = useWorkspaceController();
  const workspaceMode = workspaceController.mode;
  const workspaceModeUi = getWorkspaceModeUiPolicy(workspaceMode);
  const isAssemblyWorkspace = workspaceModeUi.isAssembly;
  const {
    hasExplicitWorldImport,
    iluAssemblyParam,
    iluCalibrateParam,
    iluFocusJointParam,
    iluSessionParam,
    thumbnailParams,
    worldImportParams,
  } = useIndexPageParams();
  const initialCollaborationSession = useInitialCollaborationSession();
  const hasExplicitWorldLayoutImport = worldImportParams.worldLayoutImportUrl.trim().length > 0;
  const skipDefaultWorldLayoutAutoImportRef = useRef(false);
  const [demoManifestPreferencesLoad, setDemoManifestPreferencesLoad] =
    useState<DemoManifestPreferencesLoad | null>(null);
  const thumbnailMode = thumbnailParams.enabled;
  const cameras = useCameraStore((state) => state.cameras);
  const selectedCameraId = useCameraStore((state) => state.selectedCameraId);
  const addCamera = useCameraStore((state) => state.addCamera);
  const removeCamera = useCameraStore((state) => state.removeCamera);
  const updateCamera = useCameraStore((state) => state.updateCamera);
  const clearCameras = useCameraStore((state) => state.clearCameras);
  const addObject = useObjectStore((state) => state.addObject);
  const clearObjects = useObjectStore((state) => state.clearObjects);
  const objects = useObjectStore((state) => state.objects);
  const removeObject = useObjectStore((state) => state.removeObject);

  const updateTrackedJoint = useObjectStore((state) => state.updateTrackedJoint);
  const githubSource = useGitHubSourceStore((state) => state.source);
  const setGitHubSource = useGitHubSourceStore((state) => state.setSource);
  const clearGitHubSource = useGitHubSourceStore((state) => state.clearSource);
  const {
    selectedJoint,
    setSelectedJoint,
    selectedLink,
    setSelectedLink,
    hoveredJoint,
    setHoveredJoint,
    hoveredLink,
    setHoveredLink,
    endEffectorLink,
    setEndEffectorLink,
    endEffectorCandidates,
    deletedJoints,
    toggleDeletedJoint,
    jointValues,
    setJointValue: setStoreJointValue,
    setJointValues,
    clearSelection,
    setContext: setSelectionContext,
  } = useUrdfSelection();
  const [availableJoints, setAvailableJoints] = useState<string[]>([]);
  const {
    urdfFile,
    activeUrdfPath,
    urdfDocuments,
    urdfBasePath,
    packageRoots,
    meshFiles,
    isLoading,
    hasLoadedFiles,
    urdfAnalysis,
    jointLimits,
    jointAxes,
    originalJointAxes,
    availableLinks,
    originalUrdfContent,
    vizUrdfContent,
    originalVizUrdfContent,
    savedVizUrdfContent,
    debugMeshInfo,
    unmatchedURDFRefs,
    absoluteFileMeshRefs,
    missingPackageRefs,
    urdfValidationError,
    showLoadIssues,
    urdfLoadRevision,
    setShowLoadIssues,
    setSavedVizUrdfContent,
    setOriginalVizUrdfContent,
    setJointLimits,
    setJointAxes,
    setOriginalJointAxes,
    setVizUrdfContent,
    setUrdfFile,
    createUrdfFile,
    updateUrdfFile,
    resetLoadedUrdf,
    loadUrdfText,
    loadFilesFromFolder,
    hydrateLoadedAssetsFromFiles,
    addMeshFilesFromFiles,
  } = useUrdfLoader({
    onClearSelection: clearSelection,
    onAutoSelectEndEffector: setEndEffectorLink,
  });
  const [hasWorldOnlyContent, setHasWorldOnlyContent] = useState(false);
  const [nativeRobotSource, setNativeRobotSource] = useState<NativeRobotSource | null>(null);
  const [savedPose, setSavedPose] = useState<Record<string, number>>();
  const recoveredCheckpoint = useRef<UrdfCheckpoint | undefined>(undefined);
  const recoveredConvertedDraftId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const checkpoint = recoveredCheckpoint.current;
    recoveredCheckpoint.current = undefined;
    recoveredConvertedDraftId.current = undefined;
    setSavedPose(checkpoint?.jointValues);
    if (checkpoint) setSavedVizUrdfContent(checkpoint.content);
  }, [urdfLoadRevision, setSavedVizUrdfContent]);
  const pendingPose = useRef<Record<string, number> | null>(null);
  const convertedWorkspace = useRef(false);
  const converting = useRef(false);
  const currentSource = useRef(nativeRobotSource);
  currentSource.current = nativeRobotSource;
  const applyRecoveredUrdfPose = useCallback((
    values: Record<string, number>,
    joint: string | null,
    checkpoint?: UrdfCheckpoint,
  ) => {
    recoveredCheckpoint.current = checkpoint;
    pendingPose.current = values;
    setJointValues(values);
    if (joint && Number.isFinite(values[joint])) setSelectedJoint(joint);
  }, [setJointValues, setSelectedJoint]);
  const openConvertedUrdf = useCallback((source: ConvertedUrdf) => {
    recoveredConvertedDraftId.current = source.draftId;
    loadUrdfText(source.urdf, { filename: source.filename, meshFiles: source.meshFiles });
    applyRecoveredUrdfPose(source.jointValues, source.selectedJoint ?? null, source.checkpoint);
    useJointStore.setState({ dragHistory: source.dragHistory });
    convertedWorkspace.current = true;
    setNativeRobotSource(null);
    setHasWorldOnlyContent(false);
    setShowUrdfEditor(true);
  }, [applyRecoveredUrdfPose, loadUrdfText]);
  const [scenariosDialogOpen, setScenariosDialogOpen] = useState(false);
  const [waypointRecorderOpen, setWaypointRecorderOpen] = useState(false);
  const hasEnteredWorkspace = hasLoadedFiles || hasWorldOnlyContent;
  const { recovery: localDraftRecovery, save: saveLocalDraft, ready: localReady } = useLocalUrdfDraft({
    converted: convertedWorkspace.current,
    convertedDraftId: convertedWorkspace.current ? recoveredConvertedDraftId.current : undefined,
    convertedCheckpoint: convertedWorkspace.current ? recoveredCheckpoint.current : undefined,
    enabled: hasLoadedFiles && !nativeRobotSource && !thumbnailMode && !DEMO_MODE,
    hasEnteredWorkspace,
    content: vizUrdfContent,
    loadRevision: urdfLoadRevision,
    selectedJoint,
    onRecoverPose: applyRecoveredUrdfPose,
    filename: activeUrdfPath?.split("/").pop() || urdfFile?.name.replace(/^viz-/, ""),
    activePath: activeUrdfPath ?? undefined,
    basePath: urdfBasePath,
    meshFiles,
    packageRoots,
    urdfDocuments,
    loadUrdfText,
  });
  const {
    saveNative, revertNative, canRevertNative, ready: nativeReady,
    discardNativeRobotDraft,
    recoverNativeRobot,
    recoveryDraft: nativeRecoveryDraft,
  } = useNativeRobotDraft({
    onRecoverUrdf: openConvertedUrdf,
    hasEnteredWorkspace,
    nativeRobotSource,
    setHasWorldOnlyContent,
    setNativeRobotSource,
  });
  const [resuming, setResuming] = useState(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return navigation?.type === "reload" && !DEMO_MODE && !thumbnailMode &&
      !hasExplicitWorldImport && !hasExplicitWorldLayoutImport && !iluSessionParam && !iluAssemblyParam && !initialCollaborationSession;
  });
  useEffect(() => {
    if (!resuming || (!hasEnteredWorkspace && (!localReady || !nativeReady))) return;
    const timer = window.setTimeout(() => {
      setResuming(false);
      if (hasEnteredWorkspace) return;
      const target = draftToResume(localDraftRecovery, nativeRecoveryDraft);
      try {
        if (target === "local") localDraftRecovery?.onRecover();
        if (target === "native") recoverNativeRobot();
      } catch {
        toast.error("Could not reopen the robot. Review your saved drafts to recover it.");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [resuming, hasEnteredWorkspace, localReady, nativeReady, localDraftRecovery, nativeRecoveryDraft, recoverNativeRobot]);
  const handleOpenWorldOnlyWorkspace = useCallback(() => {
    setHasWorldOnlyContent(true);
  }, []);
  const handleNativeRobotSelected = useCallback(
    async (files: File[], primaryPath: string, format: NativeRobotFormat): Promise<void> => {
      setNativeRobotSource({
        files,
        primaryPath,
        format,
        label: primaryPath.split("/").pop() || `${format} robot`,
      });
      setHasWorldOnlyContent(true);
    },
    []
  );
  const {
    handleLoadGitHubSource,
    handleLoadUrlSource,
    loadDemoUrdfTextWithFreshCameras,
    loadFilesFromFolderWithFreshCameras,
  } = useIndexSourceLoaders({
    clearCameras,
    clearGitHubSource,
    loadFilesFromFolder,
    loadUrdfText,
    setGitHubSource,
    onNativeRobotSelected: handleNativeRobotSelected,
  });
  const [urdfContentVersion, setUrdfContentVersion] = useState<number>(0);
  const markUrdfContentReloaded = useCallback(
    () => setUrdfContentVersion((prev) => prev + 1),
    []
  );
  const handleDemoManifestPreferences = useCallback((load: DemoManifestPreferencesLoad) => {
    setDemoManifestPreferencesLoad({
      activePath: load.activePath,
      preferences: { ...load.preferences },
    });
  }, []);
  const activeDemoManifestPreferences: DemoManifestPreferencesLoad["preferences"] =
    activeUrdfPath && demoManifestPreferencesLoad?.activePath === activeUrdfPath
      ? demoManifestPreferencesLoad.preferences
      : {};
  const suppressDefaultWorldLayoutAutoImport = Boolean(
    activeDemoManifestPreferences.suppressDefaultWorldLayoutAutoImport
  );
  const {
    collaborationOwner,
    collaborationOwnerToken,
    collaborationPeerCount,
    collaborationSharingEnabled,
    collaborationSessionId,
    collaborationStatus,
    createShareLink: createCollaborationShareLink,
    rotateShareLink: rotateCollaborationShareLink,
    setCollaborationSharingEnabled,
    updateUrdfFileWithCollaboration,
  } = useUrdfCollaboration({
    activeUrdfPath,
    hasLoadedFiles,
    initialSession: initialCollaborationSession,
    loadUrdfText,
    markUrdfContentReloaded,
    updateUrdfFile,
    urdfBasePath,
    urdfFileName: urdfFile?.name,
    vizUrdfContent,
  });
  const { attachedIluSessionId, isAttachingIluSession } = useIluSessionBridge({
    clearGitHubSource,
    hydrateLoadedAssetsFromFiles,
    iluSessionParam,
    loadUrdfText,
    markUrdfContentReloaded,
    setOriginalVizUrdfContent,
    setSavedVizUrdfContent,
    setGitHubSource,
    updateUrdfFile,
    vizUrdfContent,
  });
  const assemblySelectedRobots = useAssemblyStore((state) => state.selectedRobots);
  const duplicateAssemblyRobot = useAssemblyStore((state) => state.duplicateRobot);
  const setAssemblySelectedUrdfPaths = useAssemblyStore((state) => state.setSelectedUrdfPaths);
  const assemblyContactPairs = useAssemblyPlacementStore((state) => state.contactPairs);
  const assemblyPoses = useAssemblyPlacementStore((state) => state.poses);
  const clearAssemblySelection = useAssemblyStore((state) => state.clear);
  const clearAssemblyPlacement = useAssemblyPlacementStore((state) => state.clear);
  const {
    assemblyHasPhysicalContact,
    assemblyInspector,
    assemblyIssueReportUrl,
    assemblyPrimaryModel,
    assemblyProposalRequested,
    assemblySecondaryModels,
    substitutionSession,
    requestAssemblyProposal,
  } = useAssemblyWorkspaceState({
    activeUrdfPath,
    assemblyContactPairs,
    assemblyPoses,
    assemblySelectedRobots,
    clearAssemblyPlacement,
    clearAssemblySelection,
    isAssemblyWorkspace,
    packageRoots,
    urdfDocuments,
    vizUrdfContent,
  });
  const { isAttachingIluAssembly } = useIluAssemblyBridge({
    iluAssemblyParam,
    loadFilesFromFolder: loadFilesFromFolderWithFreshCameras,
    clearGitHubSource,
    clearAssemblySelection,
    clearAssemblyPlacement,
    setAssemblySelectedUrdfPaths,
    onWorkspaceModeChange: workspaceController.setMode,
  });
  const handleRequestAssemblyProposal = useCallback(() => {
    if (!assemblyHasPhysicalContact) {
      toast.message("No contact detected yet. Generating a heuristic proposal.");
    }
    requestAssemblyProposal();
  }, [assemblyHasPhysicalContact, requestAssemblyProposal]);
  const studioIssueReportUrl = useStudioIssueReportUrl({
    enabled: workspaceModeUi.showStudioIssueReport,
    urdfFileName: urdfFile?.name,
    workspaceMode,
  });
  const playbackHandlers = useViewerPlaybackStore((state) => state.handlers);
  const [inertiaReliability, setInertiaReliability] = useState<InertiaReliabilityEntry[]>([]);
  const {
    activeInertiaVisualizationScopeKey,
    activeRobotMirrorAction,
    applyAcceptedUrdfReviewState,
    bakePreviewSession,
    canonicalSynthesisPreview,
    hasExternalSimulationPrepFixActionInFlight,
    hoveredInertiaVisualizationPreview,
    inertialSynthesisSession,
    isRobotMirrorActing,
    pinnedRepeatedInertiaSymmetryChains,
    repeatedInertiaGroupAction,
    repeatedInertiaOutcomeByGroupKey,
    repeatedInertiaResolvedGroupKeys,
    repeatedInertiaSymmetryActingChainKey,
    repeatedInertiaSymmetryActingProgress,
    repeatedInertiaSymmetryCenterMode,
    repeatedInertiaSymmetryOutcomeByChainKey,
    resetSimulationPrepReviewState: resetSimulationPrepReviewSessionState,
    robotMirrorOutcome,
    setActiveInertiaVisualizationScopeKey,
    setActiveRobotMirrorAction,
    setBakePreviewSession,
    setCanonicalSynthesisPreview,
    setHoveredInertiaVisualizationPreview,
    setInertialSynthesisSession,
    setIsRobotMirrorActing,
    setRepeatedInertiaGroupAction,
    setRepeatedInertiaOutcomeByGroupKey,
    setRepeatedInertiaResolvedGroupKeys,
    setRepeatedInertiaSymmetryActingChainKey,
    setRepeatedInertiaSymmetryActingProgress,
    setRepeatedInertiaSymmetryCenterMode,
    setRobotMirrorOutcome,
    setShowHealthActionPanel,
    setSimulationPrepResetPoseRequestKey,
    showHealthActionPanel,
    simulationPrepResetPoseRequestKey,
    simulationPrepReviewResetRevision,
  } = useSimulationPrepReviewState();
  const {
    setIsPlaying,
    setHasAnimationFrames,
    rotationPlaneVisible,
    collisionsVisible,
    setCollisionsVisible,
    collisionSimplifyLinks,
    setCollisionSimplifyLinks,
    collisionMergedLinks,
    setCollisionMergedLinks,
    collisionVisibility,
    setCollisionVisibility,
    inertialVisualization,
    setInertialVisualization,
    handleFrameChange,
  } = useUrdfViewer();
  const {
    sidebarWidth,
    isSidebarCollapsed,
    rightSidebarWidth,
    isRightSidebarCollapsed,
    leftSidebarTopPanelHeight,
    handleSidebarToggle,
    handleRightSidebarToggle,
    handleSidebarResizeStart,
    handleRightSidebarResizeStart,
    handleLeftSidebarVerticalResizeStart,
  } = useLayout();
  const [showUrdfEditor, setShowUrdfEditor] = useState(false);
  const [urdfViewMode, setUrdfViewMode] = useState<UrdfViewMode>("split");
  const [rotationAxis, setRotationAxis] = useState<RotationAxis>("z");
  const [urdfEditorSplitView, setUrdfEditorSplitView] = useState(false);
  const [angleUnit, setAngleUnit] = useState<AngleUnit>("rad");
  const {
    clearSimulationPrepViewerHighlights,
    closeSimulationPrepPanel,
    discardSimulationPrepViewerHighlightSnapshot,
    enableSimulationPrepViewerHighlights,
    openSimulationPrepPanel,
  } = useSimulationPrepViewerHighlights({
    panelOpen: showHealthActionPanel,
    setActiveInertiaVisualizationScopeKey,
    setHoveredInertiaVisualizationPreview,
    setInertialVisualization,
    setShowHealthActionPanel,
    setShowLoadIssues,
    setSimulationPrepResetPoseRequestKey,
  });
  const {
    exportCamerasAsJSON,
    exportCamerasAsYAML,
    hasCamerasToExport,
  } = useCameraExportActions({ cameras });
  const canRevert = useMemo(
    () => Boolean(savedVizUrdfContent && (savedPose || savedVizUrdfContent !== vizUrdfContent)),
    [savedVizUrdfContent, vizUrdfContent, savedPose],
  );
  const saveWorkspace = useCallback(async (content: string) => {
    const jointValues = pendingPose.current ?? useJointStore.getState().jointValues;
    try {
      await saveLocalDraft(content, { content, jointValues });
    } catch {
      toast.error("Could not save this URDF and its meshes in browser storage.");
      return;
    }
    setSavedPose(jointValues);
    setSavedVizUrdfContent(content);
    toast.success("Changes saved");
  }, [saveLocalDraft, setSavedVizUrdfContent]);
  const handleSave = useCallback(() => {
    if (nativeRobotSource) {
      void saveNative().then(() => toast.success("Changes saved"))
        .catch(() => toast.error("Could not save this robot and its pose in browser storage."));
      return;
    }
    if (!vizUrdfContent) {
      toast.error("No URDF content to save");
      return;
    }
    void saveWorkspace(vizUrdfContent);
  }, [saveWorkspace, vizUrdfContent, nativeRobotSource, saveNative]);
  const handleRevert = useCallback(() => {
    if (nativeRobotSource) {
      revertNative();
      return;
    }
    if (!savedVizUrdfContent) {
      toast.error("No saved URDF content found");
      return;
    }
    if (savedPose) {
      pendingPose.current = savedVizUrdfContent !== vizUrdfContent ? savedPose : null;
      setJointValues(savedPose);
    }
    if (savedVizUrdfContent !== vizUrdfContent) updateUrdfFileWithCollaboration(savedVizUrdfContent);
    toast.success("Reverted to last saved file");
  }, [savedVizUrdfContent, updateUrdfFileWithCollaboration, savedPose, setJointValues, vizUrdfContent, nativeRobotSource, revertNative]);
  // Object creation state
  const {
    isOpen: objectCreatorOpen,
    type: objectCreatorType,
    open: openObjectCreator,
    close: closeObjectCreator,
    robotBoundingBox,
    setRobotBoundingBox,
  } = useObjectCreatorStore();
  const [robot, setRobot] = useState<URDFRobot | null>(null);
  const repeatedInertiaSymmetryLinkCentersLocal = useRepeatedInertiaSymmetryLinkCentersLocal(robot);
  const resolvedRobotName = useMemo(
    () => parseRobotNameFromUrdf(vizUrdfContent || originalUrdfContent),
    [vizUrdfContent, originalUrdfContent]
  );
  const {
    collaborationInviteAction,
    handleCreateCollaborationLink,
    handleEmailCollaborationLink,
    handleResetCollaborationLink,
  } = useCollaborationInviteActions({
    collaborationStatus,
    createShareLink: createCollaborationShareLink,
    resolvedRobotName,
    rotateShareLink: rotateCollaborationShareLink,
  });
  const {
    buildCurrentWorldSceneRegistryEnvelope,
    handleExportCurrentWorldSceneLayer,
    handleImportDefaultWorldLayoutFromDialog,
    handleImportWorldLayoutFromEntry,
    handleImportWorldLayoutFromFileDialog,
    handleImportWorldLayoutFromFolderDialog,
    handleImportWorldLayoutFromLinkDialog,
    handleImportWorldLayoutFromUrl,
    handleImportSplatBackground,
    handleImportWorkspaceChangeSet,
    handleExportWorldRolloutCampaign,
    handleImportWorldRolloutResults,
    handleListWorldScenePackages,
    handleLoadWorldScenePackageFromRegistry,
    handleOpenWorldHubBrowser,
    handlePublishCurrentWorldScenePackage,
    handlePublishCurrentWorldScenePackageToHub,
    handleRunLocalWorldRollout,
    handleSubmitWorldPublishDialog,
    handleValidateCurrentWorldScenePackage,
    isImportingWorldLayout,
    isPublishingWorldPackage,
    publishTargetLabel,
    refreshWorldRegistry,
    setIsImportingWorldLayout,
    setWorldLayoutImportDialogOpen,
    setWorldLayoutImportUrlDraft,
    setWorldPublishDialogOpen,
    setWorldPublishDraft,
    setWorldRolloutReviewOpen,
    setWorldRegistryFilterText,
    setWorldRegistryOpen,
    worldRolloutReview,
    worldRolloutReviewOpen,
    worldLayoutImportDialogOpen,
    worldLayoutImportUrlDraft,
    worldPublishDialogOpen,
    worldPublishDraft,
    worldRegistryEntries,
    worldRegistryFilterText,
    worldRegistryLoading,
    worldRegistryOpen,
  } = useWorldSceneManager({
    addCamera,
    addObject,
    cameras,
    clearCameras,
    clearObjects,
    hasExplicitWorldImport,
    hasExplicitWorldLayoutImport,
    hasLoadedFiles,
    jointValues,
    getObjectsForTransfer: () => useObjectStore.getState().objects,
    objects,
    originalUrdfContent,
    resolvedRobotName,
    skipDefaultWorldLayoutAutoImportRef,
    suppressDefaultWorldLayoutAutoImport,
    setJointValues,
    updateUrdfFile: updateUrdfFileWithCollaboration,
    vizUrdfContent,
    worldImportParams,
  });
  const handleOpenUsdSource = useCallback(async (sourceUrl: string): Promise<void> => {
    const normalizedSourceUrl = normalizeRemoteSourceUrl(sourceUrl);
    const directHuggingFaceUsdUrl = (() => {
      try {
        const parsed = new URL(normalizedSourceUrl);
        const parts = parsed.pathname.split("/").filter(Boolean);
        const isDatasetFile =
          parsed.hostname.toLowerCase().endsWith("huggingface.co") &&
          parts[0] === "datasets" &&
          parts.length >= 6 &&
          (parts[3] === "blob" || parts[3] === "resolve") &&
          /\.(usd|usda|usdc|usdz)$/i.test(parts.slice(5).join("/"));
        if (!isDatasetFile) return null;
        if (parts[3] === "resolve") return parsed.toString();
        parts[3] = "resolve";
        parsed.pathname = `/${parts.join("/")}`;
        return parsed.toString();
      } catch {
        return null;
      }
    })();
    if (directHuggingFaceUsdUrl) {
      const packageSource = await loadPinnedHuggingFaceUsdPackage(normalizedSourceUrl);
      setNativeRobotSource({
        ...packageSource,
      });
      setHasWorldOnlyContent(true);
      toast.success("Pinned Hugging Face OpenUSD file opened.");
      return;
    }
    const response = await fetch(`${API_BASE_URL}/usd/import-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ source_url: normalizedSourceUrl }),
    });
    const responseText = await response.text();
    const payload = (() => {
      try {
        return JSON.parse(responseText) as { detail?: string; world_url?: string; native_url?: string };
      } catch {
        return {};
      }
    })();
    if (!response.ok || (!payload.world_url && !payload.native_url)) {
      const detail = payload.detail ?? responseText.slice(0, 240).trim();
      throw new Error(detail || `OpenUSD import failed (HTTP ${response.status})`);
    }
    if (payload.native_url) {
      setNativeRobotSource({
        format: "USD",
        files: [],
        primaryPath: "",
        label: normalizedSourceUrl.split("/").pop() || "OpenUSD robot",
        url: `${API_BASE_URL}${payload.native_url}`,
      });
    } else if (payload.world_url) {
      await handleImportWorldLayoutFromEntry(`${API_BASE_URL}${payload.world_url}`);
    }
    setHasWorldOnlyContent(true);
    toast.success("OpenUSD preview opened. Source revision and provenance are preserved.");
  }, [handleImportWorldLayoutFromEntry]);
  const handleConvertNativeToUrdf = useCallback(async () => {
    if (!nativeRobotSource || converting.current) return;
    converting.current = true;
    try {
      let result: {
        urdf: string;
        jointNames: Record<string, string>;
        jointScales?: Record<string, number>;
        meshAssets: Record<string, string | Uint8Array>;
        report: { warnings: string[] };
      };
      if (nativeRobotSource.format === "USD") {
        const form = new FormData();
        form.append("primary_path", nativeRobotSource.primaryPath);
        for (const file of nativeRobotSource.files) form.append("files", file, file.webkitRelativePath || file.name);
        const imported = nativeRobotSource.url?.match(/\/usd\/imports\/([a-zA-Z0-9-]+)\/source\//);
        const endpoint = imported ? `/usd/imports/${imported[1]}/convert-urdf` : "/usd/convert-urdf";
        const response = await fetch(API_BASE_URL + endpoint, { method: "POST", body: imported ? undefined : form });
        const converted = await response.json();
        if (!response.ok || !converted.urdf) throw new Error(converted.detail || "USD conversion failed.");
        result = converted;
      } else {
        const { compiledMJCFModel, structure, liveQposGetter } = useNativeRobotStructureStore.getState();
        if (!compiledMJCFModel || !structure) throw new Error("Wait for the MJCF model to finish loading.");
        const qpos = liveQposGetter?.() ?? undefined;
        result = { ...convertCompiledMJCFToURDF(compiledMJCFModel, structure, qpos), jointScales: {} };
      }
      if (currentSource.current !== nativeRobotSource) return;
      const meshFiles = Object.fromEntries(Object.entries(result.meshAssets).map(([path, asset]) => {
        if (typeof asset === "string") {
          return [path, base64ToBlob({ base64Content: asset, mimeType: path.endsWith(".glb") ? "model/gltf-binary" : "model/stl" })];
        }
        const bytes = new Uint8Array(asset);
        return [path, new Blob([bytes.buffer as ArrayBuffer], { type: "model/stl" })];
      }));
      const nativePose = useNativeRobotStructureStore.getState();
      const { jointValues, dragHistory } = remapJointPose(
        nativePose.jointValues,
        result.jointNames,
        result.jointScales ?? {},
        nativePose.dragHistory,
      );
      const source = {
        filename: nativeRobotSource.label.replace(/\.[^.]+$/, "") + ".urdf",
        urdf: result.urdf,
        meshFiles,
        jointValues,
        dragHistory,
        selectedJoint: nativePose.selectedPath ? result.jointNames[nativePose.selectedPath] ?? null : null,
        draftId: resolveDraftId(),
      };
      await saveConvertedUrdf(source, source.draftId);
      if (currentSource.current !== nativeRobotSource) return;
      openConvertedUrdf(source);
      if (result.report.warnings.length) toast.info(result.report.warnings[0]);
      else toast.success(`Converted ${nativeRobotSource.format} to editable URDF.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `${nativeRobotSource.format} conversion failed.`);
    }
    finally {
      converting.current = false;
    }
  }, [nativeRobotSource, openConvertedUrdf]);
  const { workspaceTransfer } = useWorkspaceTransferLauncher({
    activeUrdfPath,
    attachedIluSessionId,
    buildCurrentWorldSceneRegistryEnvelope,
    getWorldObjectCountForTransfer: () => useObjectStore.getState().objects.length,
    meshFiles,
    originalUrdfContent,
    packageRoots,
    vizUrdfContent,
    worldCameraCount: cameras.length,
    worldObjectCount: objects.length,
  });
  const { handleImportDemoWorldLayoutFromDialog, handlePlayDemoMotion } =
    useCameraRuntimeOrchestration({
    activeUrdfPath,
    addCamera,
    addObject,
    availableJoints,
    availableLinks,
    cameras,
    endEffectorLink,
    hasLoadedFiles,
    hydrateDemoAssetsFromFiles: hydrateLoadedAssetsFromFiles,
    jointLimits,
    loadDemoUrdfTextWithFreshCameras,
    loadFilesFromFolderWithFreshCameras,
    onDemoManifestPreferences: handleDemoManifestPreferences,
    playbackHandlers,
    prepareDemoWorldLayoutOnMotion: Boolean(
      activeDemoManifestPreferences.prepareDemoWorldLayoutOnMotion
    ),
    removeCamera,
    removeObject,
    preserveDemoWorldLayoutOnMotion: Boolean(
      activeDemoManifestPreferences.preserveDemoWorldLayoutOnMotion
    ),
    robot,
    robotBoundingBox,
    setIsImportingWorldLayout,
    setWorldLayoutImportDialogOpen,
    setWorldLayoutImportUrlDraft,
    skipDefaultWorldLayoutAutoImportRef,
    thumbnailMode,
    thumbnailParams,
    updateCamera,
    updateTrackedJoint,
    urdfAnalysis,
    urdfFileName: urdfFile?.name,
    vizUrdfContent,
    originalUrdfContent,
  });

  const {
    handleApplySubstitution,
    handleDuplicateAssemblyRobot,
    handleExportAssemblyUrdf,
  } = useAssemblyActions({
    activeUrdfPath,
    assemblyHasPhysicalContact,
    assemblyPoses,
    assemblySelectedRobots,
    clearAssemblyPlacement,
    clearAssemblySelection,
    duplicateAssemblyRobot,
    fallbackUrdfFileName: urdfFile?.name,
    isAssemblyWorkspace,
    loadUrdfText,
    meshFiles,
    packageRoots,
    setWorkspaceMode: workspaceController.setMode,
    substitutionSession,
    urdfDocuments,
    vizUrdfContent,
  });
  // Camera creation state
  const {
    isCameraCreatorOpen,
    setIsCameraCreatorOpen,
    isCameraUploadOpen,
    setIsCameraUploadOpen,
    isPovCamerasOverlayOpen,
    setIsPovCamerasOverlayOpen,
  } = useCameraPanels();

  // Keep selection context in sync for auto end-effector selection and validity checks
  useEffect(() => {
    setSelectionContext({ vizUrdfContent, availableLinks, urdfAnalysis });
  }, [vizUrdfContent, availableLinks, urdfAnalysis, setSelectionContext]);

  const loadedFile = useRef<File | null>(null);
  const editedPose = useRef<{ file: File | null; values: Record<string, number> } | null>(null);
  const handleJointChange = useCallback((jointName: string, value: number) => {
    // The sidebar can accept edits before the lazy viewer finishes loading.
    if (urdfFile && loadedFile.current !== urdfFile) {
      if (editedPose.current?.file !== urdfFile) editedPose.current = { file: urdfFile, values: {} };
      editedPose.current.values[jointName] = value;
    }
    const timestamp =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    setStoreJointValue(jointName, value, {
      enforceVelocity: false,
      timestamp,
    });
  }, [setStoreJointValue, urdfFile]);

  const handleIkApplied = useCallback((
    values: Record<string, number>,
    metadata?: IkAppliedMetadata,
  ) => {
    const timestamp =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    Object.entries(values).forEach(([jointName, value]) => {
      if (!Number.isFinite(value)) return;
      setStoreJointValue(jointName, value, {
        // IK apply should be immediate; velocity limiting makes camera-attached motion lag.
        enforceVelocity: false,
        timestamp,
      });
    });
    void metadata;
  }, [setStoreJointValue]);


  const {
    handleVizUrdfChange,
    handleLinkNameChange,
    handleJointAxisChange,
    handleJointOriginChange,
    handleResetAxis,
    handleJointTypeChange,
    handleJointLimitsChange,
    handleJointVelocityChange,
    handleJointEffortChange,
    handleJointNameChange,
    handleJointLinkChange,
    handleResetRotation,
  } = useUrdfEditHandlers({
    vizUrdfContent,
    originalVizUrdfContent,
    originalJointAxes,
    selectedJoint,
    setSelectedJoint,
    setAvailableJoints,
    updateUrdfFile: updateUrdfFileWithCollaboration,
    setUrdfContentVersion,
  });

  const {
    handleCanonicalOrder,
    handlePrettyPrint,
    handleNormalizeAxes,
    handleAlignOrientation,
    handleFixMeshPaths,
    handleRotateRobot,
    getExportUrdfContent,
    robotName,
    handleDeleteJoint,
  } = useUrdfUtilityHandlers({
    vizUrdfContent,
    deletedJoints,
    toggleDeletedJoint,
    handleVizUrdfChange,
    updateUrdfFile: updateUrdfFileWithCollaboration,
    meshFiles,
    urdfBasePath,
    packageRoots,
    githubSource,
    addMeshFilesFromFiles,
  });

  const bakePreviewStats = useMemo(
    () => (bakePreviewSession ? buildUrdfBakePreviewStats(bakePreviewSession) : null),
    [bakePreviewSession]
  );
  const inertialAuditSummary = useMemo(() => buildInertialAuditSummary(urdfAnalysis), [urdfAnalysis]);
  const inertialDraftBaseContent = useMemo(
    () => canonicalSynthesisPreview?.draftContent ?? bakePreviewSession?.stagedContent ?? vizUrdfContent,
    [bakePreviewSession?.stagedContent, canonicalSynthesisPreview?.draftContent, vizUrdfContent]
  );
  const physicsGenerationSourceContent = useMemo(
    () =>
      resolveSimulationPrepPhysicsSourceContent({
        stagedDraftContent: inertialSynthesisSession?.draftContent,
        baseContent: inertialDraftBaseContent,
      }),
    [inertialDraftBaseContent, inertialSynthesisSession?.draftContent]
  );
  const meshFilesCacheKey = useMemo(() => buildMeshFilesCacheKey(meshFiles), [meshFiles]);
  const packageRootsCacheKey = useMemo(
    () => buildPackageRootsCacheKey(packageRoots),
    [packageRoots]
  );
  const {
    framePreflightSession,
    handleOpenGeneratePhysicsDialog,
    isPhysicsPreflightLoading,
    loadPhysicsPreflight,
    physicsPreflightSession,
    refreshSimulationPrepPreparation,
  } = useSimulationPrepPreflight({
    hasLoadedFiles,
    meshFiles,
    meshFilesCacheKey,
    packageRoots,
    packageRootsCacheKey,
    physicsGenerationSourceContent,
    urdfBasePath,
    vizUrdfContent,
  });
  const orientationCard = framePreflightSession?.orientationCard ?? null;
  const robotFrameLint: RobotFrameLintResult | null = framePreflightSession?.frameLint ?? null;
  const orientationReviewState = useMemo(
    () =>
      buildOrientationReviewState({
        orientationCard,
        robotFrameLint,
      }),
    [orientationCard, robotFrameLint]
  );
  const orientationNeedsAttention = orientationReviewState.needsAttention;
  const orientationSummary = orientationReviewState.summary;
  const orientationStatus = orientationReviewState.status;
  const canAlignOrientation = orientationReviewState.canAlignOrientation;
  const canPreviewBakeVisualTransforms =
    orientationReviewState.canPreviewBakeVisualTransforms;
  const {
    handleGenerateInertialDraft,
    handleGeneratePhysicsDraft,
    handleGenerateRegularizedPhysicsDraft,
    handleGenerateVoxelPhysicsDraft,
    isPhysicsActionInFlight,
    physicsActionStatusByKey,
  } = useSimulationPrepPhysicsActions({
    externalActionInFlight: hasExternalSimulationPrepFixActionInFlight,
    inertialDraftBaseContent,
    loadPhysicsPreflight,
    meshFiles,
    packageRoots,
    physicsGenerationSourceContent,
    physicsPreflightSession,
    setInertialSynthesisSession,
    setUrdfViewMode,
    showUrdfEditor,
    urdfBasePath,
    vizUrdfContent,
  });
  const hasSimulationPrepFixActionInFlight =
    isPhysicsActionInFlight || hasExternalSimulationPrepFixActionInFlight;
  const inertialSynthesisSummary = useMemo(
    () =>
      inertialSynthesisSession ? buildInertialSynthesisSummary(inertialSynthesisSession.synthesis) : null,
    [inertialSynthesisSession]
  );
  const inertialMassDeltaSummary = useMemo<InertialMassDeltaSummary | null>(
    () =>
      inertialSynthesisSession
        ? buildInertialMassDeltaSummary({
            auditSummary: inertialSynthesisSession.audit,
            synthesisResult: inertialSynthesisSession.synthesis,
          })
        : null,
    [inertialSynthesisSession]
  );

  const {
    handleCaptureCanonicalSynthesis,
    handleClearBakePreviewSession,
    handleClearCanonicalSynthesisPreview,
    handlePreviewBakeVisualTransforms,
  } = useDraftPreviewActions({
    bakePreviewSession,
    robot,
    setBakePreviewSession,
    setCanonicalSynthesisPreview,
    setShowUrdfEditor,
    setUrdfViewMode,
    vizUrdfContent,
  });
  const handleClearInertialSynthesisSession = useCallback(() => {
    setInertialSynthesisSession(null);
  }, [setInertialSynthesisSession]);
  const applySimulationPrepUrdfUpdate = useCallback(
    async ({
      nextUrdfContent,
      pinnedSymmetryChain,
      pinnedSymmetryOutcome,
      robotMirrorOutcome,
      successMessage,
    }: {
      nextUrdfContent: string;
      successMessage: string;
    } & SimulationPrepAcceptedUrdfReviewState) => {
      applyAcceptedUrdfReviewState({
        pinnedSymmetryChain,
        pinnedSymmetryOutcome,
        robotMirrorOutcome,
      });
      updateUrdfFileWithCollaboration(nextUrdfContent);
      setUrdfContentVersion((currentVersion) => currentVersion + 1);
      const preparationRefresh = await refreshSimulationPrepPreparation({ sourceUrdf: nextUrdfContent });
      const toastPlan = buildSimulationPrepUpdateToastPlan({
        successMessage,
        preparationRefreshStatus: preparationRefresh.status,
      });
      toast.success(toastPlan.successMessage);
      if (toastPlan.followupMessage) {
        toast.error(toastPlan.followupMessage);
      }
    },
    [
      applyAcceptedUrdfReviewState,
      refreshSimulationPrepPreparation,
      setUrdfContentVersion,
      updateUrdfFileWithCollaboration,
    ]
  );

  useDraftSessionInvalidation({
    bakePreviewSession,
    canonicalSynthesisPreview,
    inertialDraftBaseContent,
    inertialSynthesisSession,
    setBakePreviewSession,
    setCanonicalSynthesisPreview,
    setInertialSynthesisSession,
    vizUrdfContent,
  });

  const resetSimulationPrepReviewState = useCallback(() => {
    discardSimulationPrepViewerHighlightSnapshot();
    setInertialVisualization(createDefaultInertialVisualizationSettings());
    resetSimulationPrepReviewSessionState();
  }, [
    discardSimulationPrepViewerHighlightSnapshot,
    resetSimulationPrepReviewSessionState,
    setInertialVisualization,
  ]);

  useEffect(() => {
    if (urdfLoadRevision === 0 || !originalUrdfContent.trim()) {
      return;
    }

    // A fresh load should always start from the hidden-by-default viewer baseline,
    // even when the incoming URDF content is byte-for-byte identical to the prior load.
    resetSimulationPrepReviewState();
  }, [originalUrdfContent, resetSimulationPrepReviewState, urdfLoadRevision]);

  const {
    getResolvedExportUrdfContent,
    handleExportCurrentUrdf,
    handleExportGlb,
    handleExportBlenderRig,
    handleOpenBlenderRig,
  } = useUrdfExportActions({
    meshFiles,
    canonicalDraftContent: canonicalSynthesisPreview?.draftContent,
    getBaseExportContent: getExportUrdfContent,
    inertialDraftContent: inertialSynthesisSession?.draftContent,
    resolvedRobotName,
    robotName,
  });
  const canonicalSynthesisSupportLabel = useMemo(() => {
    const supportPlane = canonicalSynthesisPreview?.preview.supportPlane;
    if (!supportPlane?.success) {
      return null;
    }
    return formatSignedAxisLabel(supportPlane.inferredUpAxis, supportPlane.inferredUpSign);
  }, [canonicalSynthesisPreview?.preview.supportPlane]);
  const handleDeleteJointAndClearSelection = useCallback(
    (jointName: string) => {
      if (selectedJoint === jointName) {
        setSelectedJoint(null);
      }
      if (hoveredJoint === jointName) {
        setHoveredJoint(null);
      }
      handleDeleteJoint(jointName);
    },
    [handleDeleteJoint, hoveredJoint, selectedJoint, setHoveredJoint, setSelectedJoint]
  );

  useIluCalibrationFocus({
    availableJoints,
    calibrate: iluCalibrateParam,
    focusJoint: iluFocusJointParam,
    isAttachingIluSession,
    setSelectedLink,
    setSelectedJoint,
  });

  const { handleMaterialChange } = useUrdfMaterialHandlers({
    vizUrdfContent,
    updateUrdfFile: updateUrdfFileWithCollaboration,
  });

  const handleRobotJointsLoaded = useCallback((joints: string[], angles: Record<string, number>) => {
    const restored = pendingPose.current ?? (convertedWorkspace.current ? useJointStore.getState().jointValues : null);
    const edits = editedPose.current?.file === urdfFile ? editedPose.current.values : {};
    if (joints.length) pendingPose.current = null;
    const initial = { ...angles };
    for (const name of joints) {
      const value = edits[name] ?? restored?.[name];
      if (Number.isFinite(value)) initial[name] = value;
    }
    editedPose.current = null;
    loadedFile.current = urdfFile;
    startTransition(() => {
      setAvailableJoints(joints);
      setJointValues(initial);
      // Don't automatically select a joint - let user choose what to select
    });
    return initial;
  }, [setJointValues, urdfFile]);

  const hasRotationChanges = useMemo(
    () => vizUrdfContent !== originalVizUrdfContent,
    [vizUrdfContent, originalVizUrdfContent]
  );

  const meshRootHints = useMemo(() => buildMeshRootHints(debugMeshInfo), [debugMeshInfo]);

  const inertialIssues = useMemo(() => buildInertialIssues(urdfAnalysis), [urdfAnalysis]);
  const simulationPrepStatus = useMemo(
    () =>
      buildSimulationPrepStatus({
        robotFrameLint,
        missingInertialCount: inertialIssues.missing.length,
        invalidMassCount: inertialIssues.invalidMass.length,
        invalidTensorCount: inertialIssues.invalidTensor.length,
        inertialPlausibilitySummary: physicsPreflightSession?.plausibilitySummary ?? null,
        orientationSummary,
      }),
    [
      inertialIssues.invalidMass.length,
      inertialIssues.invalidTensor.length,
      inertialIssues.missing.length,
      orientationSummary,
      physicsPreflightSession,
      robotFrameLint,
    ]
  );
  const physicsDraftSummary = useMemo(
    () =>
      buildPhysicsDraftSummaryText({
        inertialSynthesisSummary,
        inertialMassDeltaSummary,
      }),
    [inertialMassDeltaSummary, inertialSynthesisSummary]
  );
  const physicsDraftFingerprint = useMemo(
    () =>
      buildPhysicsDraftFingerprint({
        inertialMassDeltaSummary,
        inertialSynthesisSummary,
      }),
    [inertialMassDeltaSummary, inertialSynthesisSummary]
  );
  const bakeDraftFingerprint = useMemo(
    () =>
      buildBakeDraftFingerprint({
        bakePreviewSession,
        entryCount: bakePreviewStats?.entryCount ?? 0,
        linkCount: bakePreviewStats?.linkNames.length ?? 0,
        meshBackedEntryCount: bakePreviewStats?.meshBackedEntryCount ?? 0,
      }),
    [bakePreviewSession, bakePreviewStats]
  );
  const canonicalDraftFingerprint = useMemo(
    () => buildCanonicalDraftFingerprint(canonicalSynthesisPreview),
    [canonicalSynthesisPreview]
  );
  const resolvedPhysicsAuditSummary = physicsPreflightSession?.auditSummary ?? inertialAuditSummary;
  const resolvedPhysicsPlausibilitySummary = physicsPreflightSession?.plausibilitySummary ?? null;
  const physicsIssueSummary = useMemo(
    () =>
      buildPhysicsIssueSummary({
        missingInertialCount: inertialIssues.missing.length,
        invalidMassCount: inertialIssues.invalidMass.length,
        invalidTensorCount: inertialIssues.invalidTensor.length,
        inertialPlausibilitySummary: resolvedPhysicsPlausibilitySummary,
      }),
    [
      inertialIssues.invalidMass.length,
      inertialIssues.invalidTensor.length,
      inertialIssues.missing.length,
      resolvedPhysicsPlausibilitySummary,
    ]
  );
  const repeatedInertiaDiagnostics = useMemo(
    () =>
      buildRepeatedInertiaDiagnostics({
        linkDataByName: urdfAnalysis?.isValid ? urdfAnalysis.linkDataByName : null,
        reliabilityEntries: inertiaReliability,
      }),
    [inertiaReliability, urdfAnalysis]
  );
  const repeatedInertiaDiagnosticsByKey = useMemo(
    () =>
      new Map(
        repeatedInertiaDiagnostics.map((group) => [group.groupKey, group] as const)
      ),
    [repeatedInertiaDiagnostics]
  );
  const repeatedInertiaSymmetryChains = useMemo(
    () =>
      buildRepeatedInertiaSymmetryChains({
        centerMode: repeatedInertiaSymmetryCenterMode,
        linkCentersLocal: repeatedInertiaSymmetryLinkCentersLocal,
        repeatedInertiaDiagnostics,
        urdfContent: vizUrdfContent,
      }),
    [
      repeatedInertiaDiagnostics,
      repeatedInertiaSymmetryCenterMode,
      repeatedInertiaSymmetryLinkCentersLocal,
      vizUrdfContent,
    ]
  );
  const robotMirrorSymmetryCheck = useMemo(
    () =>
      buildRobotMirrorSymmetryCheck({
        linkDataByName: urdfAnalysis?.isValid ? urdfAnalysis.linkDataByName : null,
        linkCentersLocal: repeatedInertiaSymmetryLinkCentersLocal,
        repeatedInertiaDiagnostics,
        urdfContent: vizUrdfContent,
      }),
    [
      urdfAnalysis,
      repeatedInertiaDiagnostics,
      repeatedInertiaSymmetryLinkCentersLocal,
      vizUrdfContent,
    ]
  );
  const displayedRepeatedInertiaSymmetryChains = useMemo(() => {
    return mergeDisplayedRepeatedInertiaSymmetryChains({
      pinnedChains: pinnedRepeatedInertiaSymmetryChains,
      repeatedInertiaSymmetryChains,
    });
  }, [pinnedRepeatedInertiaSymmetryChains, repeatedInertiaSymmetryChains]);
  const robotMirrorSelectionLinks = useMemo(
    () =>
      buildRobotMirrorSelectionLinks({
        linkDataByName: urdfAnalysis?.isValid ? urdfAnalysis.linkDataByName : null,
        repeatedInertiaDiagnostics,
        repeatedInertiaSymmetryChains: displayedRepeatedInertiaSymmetryChains,
        robotMirrorSymmetryCheck,
      }),
    [
      urdfAnalysis,
      displayedRepeatedInertiaSymmetryChains,
      repeatedInertiaDiagnostics,
      robotMirrorSymmetryCheck,
    ]
  );
  const {
    handleToggleRobotMirrorSelectionLink,
    robotMirrorFixAvailability,
    robotMirrorPlaneTouchingLinkNames,
    robotMirrorScopeKey,
    robotMirrorVisualizationState,
    selectedRobotMirrorLinkNames,
  } = useRobotMirrorSelectionController({
    meshFiles,
    packageRoots,
    repeatedInertiaSymmetryLinkCentersLocal,
    resetRevision: simulationPrepReviewResetRevision,
    robot,
    robotMirrorSelectionLinks,
    robotMirrorSymmetryCheck,
    urdfBasePath,
    vizUrdfContent,
  });
  const {
    handleAlignRobotMirrorOrientation,
    handleFixRepeatedInertiaGroup,
    handleFixRepeatedInertiaSymmetryChain,
    handleFixRobotMirrorSymmetry,
  } = useSimulationPrepRepairActions({
    applySimulationPrepUrdfUpdate,
    enableSimulationPrepViewerHighlights,
    hasSimulationPrepFixActionInFlight,
    meshFiles,
    packageRoots,
    repeatedInertiaDiagnostics,
    repeatedInertiaDiagnosticsByKey,
    repeatedInertiaSymmetryLinkCentersLocal,
    robotMirrorFixAvailability,
    robotMirrorScopeKey,
    robotMirrorSelectionLinks,
    robotMirrorSymmetryCheck,
    robotMirrorVisualizationLinkNames: robotMirrorVisualizationState.visualizationLinkNames,
    selectedRobotMirrorLinkNames,
    setActiveInertiaVisualizationScopeKey,
    setActiveRobotMirrorAction,
    setIsRobotMirrorActing,
    setRepeatedInertiaGroupAction,
    setRepeatedInertiaOutcomeByGroupKey,
    setRepeatedInertiaResolvedGroupKeys,
    setRepeatedInertiaSymmetryActingChainKey,
    setRepeatedInertiaSymmetryActingProgress,
    setRobotMirrorOutcome,
    setShowHealthActionPanel,
    urdfAnalysis,
    urdfBasePath,
    vizUrdfContent,
  });
  const {
    activeRobotMirrorVisualization: activeSimulationPrepRobotMirrorVisualization,
    activeSymmetryVisualization: activeSimulationPrepSymmetryVisualization,
    effectiveScopeKey: effectiveInertiaVisualizationScopeKey,
    handleClearInertiaVisualizationPreview,
    handlePreviewInertiaVisualizationScope,
    handleToggleInertiaVisualizationScope,
  } = useSimulationPrepVisualizationController({
    activeScopeKey: activeInertiaVisualizationScopeKey,
    displayedSymmetryChains: displayedRepeatedInertiaSymmetryChains,
    hoveredPreview: hoveredInertiaVisualizationPreview,
    inertialVisualization,
    physicsExcludedLinks: resolvedPhysicsPlausibilitySummary?.excludedLinks ?? [],
    repeatedInertiaDiagnostics,
    robotMirrorScopeKey,
    robotMirrorSymmetryCheck,
    robotMirrorVisualizationLinkNames: robotMirrorVisualizationState.visualizationLinkNames,
    setActiveScopeKey: setActiveInertiaVisualizationScopeKey,
    setHoveredPreview: setHoveredInertiaVisualizationPreview,
    setInertialVisualization,
    setShowHealthActionPanel,
  });
  const frameIssueSummary = orientationNeedsAttention ? orientationSummary : null;

  const collisionMeshStats = useMemo(
    () =>
      buildCollisionMeshStats({
        urdfAnalysis,
        meshFiles,
        urdfBasePath,
        packageRoots,
      }),
    [urdfAnalysis, meshFiles, urdfBasePath, packageRoots]
  );

  const hasLoadReviewAttentionFlag = hasLoadReviewAttention({
    urdfValidationError,
    unmatchedURDFRefs,
    absoluteFileMeshRefs,
    missingPackageRefs,
    inertialIssues,
    collisionMeshStats,
    orientationNeedsAttention,
  });

  useLoadReviewPanelController({
    activeUrdfPath,
    hasLoadedFiles,
    hasLoadReviewAttention: hasLoadReviewAttentionFlag,
    setShowLoadIssues,
    showLoadIssues,
    urdfFile,
  });

  const worldHubEnabled = isWorldHubConfigured();
  const handleGoHome = useCallback(() => {
    rememberHome();
    setNativeRobotSource(null);
    setHasWorldOnlyContent(false);
    convertedWorkspace.current = false;
    pendingPose.current = null;
    resetLoadedUrdf();
    clearCameras();
    clearObjects();
    clearGitHubSource();
    clearAssemblySelection();
    clearAssemblyPlacement();
    workspaceController.setMode("studio");
    setShowUrdfEditor(false);
    closeSimulationPrepPanel();
    setRobot(null);
    setRobotBoundingBox(null);
    navigate("/");
  }, [
    clearAssemblyPlacement,
    clearAssemblySelection,
    clearCameras,
    clearGitHubSource,
    clearObjects,
    closeSimulationPrepPanel,
    navigate,
    resetLoadedUrdf,
    setRobotBoundingBox,
    workspaceController,
  ]);

  const topNavBarProps: PageLayoutProps["topNavBarProps"] = {
    nativeRobotSource,
    workspaceMode,
    onWorkspaceModeChange: workspaceController.setMode,
    onGoHome: handleGoHome,
    onExportAssemblyUrdf: handleExportAssemblyUrdf,
    showMenus: Boolean(originalUrdfContent && vizUrdfContent),
    openExportDialog: handleExportCurrentUrdf,
    onExportGlb: convertedWorkspace.current && Object.keys(meshFiles).length ? handleExportGlb : undefined,
    onExportBlenderRig: Object.keys(meshFiles).some(path => /\.(stl|glb)$/i.test(path))
      ? handleExportBlenderRig
      : undefined,
    onOpenBlenderRig: Object.keys(meshFiles).some(path => /\.(stl|glb)$/i.test(path))
      ? handleOpenBlenderRig
      : undefined,
    onSave: handleSave,
    onRevert: handleRevert,
    canRevert: nativeRobotSource ? canRevertNative : canRevert,
    onResetRotation: handleResetRotation,
    hasRotationChanges,
    onCanonicalOrder: handleCanonicalOrder,
    onPrettyPrint: handlePrettyPrint,
    onNormalizeAxes: handleNormalizeAxes,
    onFixMeshPaths: handleFixMeshPaths,
    rotationAxis,
    setRotationAxis,
    onRotateRobot: handleRotateRobot,
    angleUnit,
    setAngleUnit,
    rendererRuntime: workspaceController.rendererRuntime,
    onRendererRuntimeChange: workspaceController.onRendererRuntimeChange,
    rendererRuntimeLocked: workspaceController.rendererRuntimeLocked,
    rendererRuntimeLockedReason: workspaceController.rendererRuntimeLockedReason,
    rosVizRuntimeAvailable: workspaceController.rosVizRuntimeAvailable,
    rosVizRuntimeUnavailableReason: workspaceController.rosVizRuntimeUnavailableReason,
    viewerProfile: workspaceController.viewerProfile,
    onViewerProfileChange: workspaceController.onViewerProfileChange,
    viewerProfileLocked: workspaceController.viewerProfileLocked,
    viewerProfileLockedReason: workspaceController.viewerProfileLockedReason,
    displaysPanelOpen: workspaceController.displaysPanelOpen,
    runtimeHealthPanelOpen: workspaceController.runtimeHealthPanelOpen,
    onToggleDisplaysPanel: workspaceController.onToggleDisplaysPanel,
    onToggleRuntimeHealthPanel: workspaceController.onToggleRuntimeHealthPanel,
    gpuMode,
    setGPUMode,
    collisionsVisible,
    setCollisionsVisible,
    showUrdfEditor,
    setShowUrdfEditor,
    urdfViewMode,
    setUrdfViewMode,
    isPovCamerasOverlayOpen,
    onOpenPovCamerasOverlay: () => setIsPovCamerasOverlayOpen(true),
    inertialVisualization,
    setInertialVisualization,
    onValidateCurrentWorldScenePackage: handleValidateCurrentWorldScenePackage,
    onPublishCurrentWorldScenePackage: handlePublishCurrentWorldScenePackage,
    onPublishCurrentWorldScenePackageToHub: worldHubEnabled
      ? handlePublishCurrentWorldScenePackageToHub
      : undefined,
    onExportWorldRolloutCampaign: handleExportWorldRolloutCampaign,
    onRunLocalWorldRollout: handleRunLocalWorldRollout,
    onImportWorldRolloutResults: handleImportWorldRolloutResults,
    onOpenWorldRolloutReview: worldRolloutReview
      ? () => setWorldRolloutReviewOpen(true)
      : undefined,
    onExportCurrentWorldSceneLayer: handleExportCurrentWorldSceneLayer,
    onImportSceneLayerFromUrl: handleImportWorldLayoutFromUrl,
    onImportSplatBackground: handleImportSplatBackground,
    onImportWorkspaceChangeSet: handleImportWorkspaceChangeSet,
    onListWorldScenePackages: handleListWorldScenePackages,
    onOpenScenarios: () => setScenariosDialogOpen(true),
    onOpenWaypointRecorder: () => setWaypointRecorderOpen(true),
    onOpenWorldHubBrowser: handleOpenWorldHubBrowser,
    openObjectCreator,
    onOpenCameraCreator: () => setIsCameraCreatorOpen(true),
    onOpenCameraUpload: () => setIsCameraUploadOpen(true),
    exportCamerasAsJSON,
    exportCamerasAsYAML,
    hasCamerasToExport,
    workspaceLauncherStatusLabel: simulationPrepStatus.label,
    workspaceLauncherNeedsAttention: simulationPrepStatus.tone !== "safe",
    onOpenWorkspaceLauncher: openSimulationPrepPanel,
    studioIssueReportUrl: studioIssueReportUrl ?? undefined,
    collaborationOwner,
    collaborationPeerCount,
    collaborationInviteAction,
    collaborationSharingEnabled,
    collaborationStatus,
    onEmailCollaborationLink: handleEmailCollaborationLink,
    onResetCollaborationLink: collaborationOwner
      ? handleResetCollaborationLink
      : undefined,
    onSetCollaborationSharingEnabled: collaborationOwner
      ? setCollaborationSharingEnabled
      : undefined,
    onCreateCollaborationLink: handleCreateCollaborationLink,
  };

  const urdfStatusBannerProps: PageLayoutProps["urdfStatusBannerProps"] = {
    isInvalid: urdfAnalysis?.isValid === false || Boolean(urdfValidationError),
    error: urdfAnalysis?.error ?? urdfValidationError,
    onOpenIssues: () => setShowLoadIssues(true),
  };

  const loadIssuesPanelProps: PageLayoutProps["loadIssuesPanelProps"] = {
    open: showLoadIssues,
    urdfError: urdfValidationError,
    unmatchedURDFRefs,
    absoluteFileMeshRefs,
    missingPackageRefs,
    collisionMeshTotal: collisionMeshStats.total,
    collisionMeshMatched: collisionMeshStats.matched,
    collisionMeshMissing: collisionMeshStats.missing,
    meshRootHints,
    simulationPrepStatusLabel: simulationPrepStatus.tone !== "safe" ? simulationPrepStatus.label : null,
    simulationPrepNeedsAttention: simulationPrepStatus.tone !== "safe",
    onFixMeshPaths: handleFixMeshPaths,
    onOpenSimulationPrep: openSimulationPrepPanel,
    onOpenUrdfEditor: () => setShowUrdfEditor(true),
    onClose: () => setShowLoadIssues(false),
  };

  const healthActionPanelProps: PageLayoutProps["healthActionPanelProps"] = {
    open: showHealthActionPanel,
    onClose: closeSimulationPrepPanel,
    statusTone: simulationPrepStatus.tone,
    statusLabel: simulationPrepStatus.label,
    statusSummary: simulationPrepStatus.summary,
    frameIssueSummary,
    physicsIssueSummary,
    physicsDraftSummary,
    physicsVoxelFallbackLinkNames: inertialSynthesisSummary?.voxelFallbackLinkNames ?? [],
    physicsRepeatedMeshCanonicalizationSummaries:
      inertialSynthesisSession?.synthesis.repeatedMeshCanonicalizationSummaries
        ?.filter((summary) => summary.strategy === "median-consensus")
        .map((summary) => ({
          groupKey: summary.groupKey,
          meshReference: summary.meshReference,
          linkNames: summary.linkNames,
        })) ?? [],
    robotMirrorVisualizationLinkNames:
      robotMirrorVisualizationState.visualizationLinkNames,
    robotMirrorSelectionLinks,
    selectedRobotMirrorLinkNames,
    robotMirrorPlaneTouchingLinkNames,
    robotMirrorSymmetryCheck,
    robotMirrorOutcome,
    repeatedInertiaSymmetryChains: displayedRepeatedInertiaSymmetryChains,
    repeatedInertiaSymmetryCenterMode,
    repeatedInertiaSymmetryOutcomeByChainKey,
    repeatedInertiaDiagnostics,
    repeatedInertiaOutcomeByGroupKey,
    repeatedInertiaResolvedGroupKeys,
    repeatedInertiaActingGroupKey: repeatedInertiaGroupAction?.groupKey ?? null,
    onFixRepeatedInertiaGroup: handleFixRepeatedInertiaGroup,
    repeatedInertiaSymmetryActingChainKey,
    repeatedInertiaSymmetryActingProgress,
    onFixRepeatedInertiaSymmetryChain: handleFixRepeatedInertiaSymmetryChain,
    onFixRobotMirrorSymmetry: handleFixRobotMirrorSymmetry,
    onAlignRobotMirrorOrientation: handleAlignRobotMirrorOrientation,
    isRobotMirrorActing,
    activeRobotMirrorAction,
    isSimulationPrepFixBusy: hasSimulationPrepFixActionInFlight,
    canAlignRobotMirrorOrientation: robotMirrorFixAvailability.value.orientationOnlyAvailable,
    canFixRobotMirrorSymmetry: robotMirrorFixAvailability.value.centerOnlyAvailable,
    isRobotMirrorAvailabilityLoading: robotMirrorFixAvailability.isLoading,
    onRepeatedInertiaSymmetryCenterModeChange: setRepeatedInertiaSymmetryCenterMode,
    activeInertiaVisualizationScopeKey: effectiveInertiaVisualizationScopeKey,
    onToggleInertiaVisualizationScope: handleToggleInertiaVisualizationScope,
    onPreviewInertiaVisualizationScope: handlePreviewInertiaVisualizationScope,
    onClearInertiaVisualizationPreview: handleClearInertiaVisualizationPreview,
    onToggleRobotMirrorSelectionLink: handleToggleRobotMirrorSelectionLink,
    physicsAuditSummary: resolvedPhysicsAuditSummary
      ? {
          totalLinkCount: resolvedPhysicsAuditSummary.totalLinkCount,
          presentLinkCount: resolvedPhysicsAuditSummary.presentLinkCount,
          validLinkCount: resolvedPhysicsAuditSummary.validLinkCount,
          missingLinkCount: resolvedPhysicsAuditSummary.missingLinkCount,
          invalidLinkCount:
            resolvedPhysicsAuditSummary.invalidMassLinkCount +
            resolvedPhysicsAuditSummary.invalidTensorLinkCount,
          repairableLinkCount: resolvedPhysicsAuditSummary.repairableLinkCount,
          totalMassKg: resolvedPhysicsAuditSummary.totalMassKg,
        }
        : null,
    physicsPlausibilitySummary: resolvedPhysicsPlausibilitySummary
      ? {
          verdict: resolvedPhysicsPlausibilitySummary.verdict,
          comparableLinkCount: resolvedPhysicsPlausibilitySummary.comparableLinkCount,
          excludedLinks: resolvedPhysicsPlausibilitySummary.excludedLinks,
          authoredMassKg: resolvedPhysicsPlausibilitySummary.authoredMassKg,
          lightEstimateMassKg: resolvedPhysicsPlausibilitySummary.lightEstimateMassKg,
          heavyEstimateMassKg: resolvedPhysicsPlausibilitySummary.heavyEstimateMassKg,
          warning: resolvedPhysicsPlausibilitySummary.warning,
          offenders: resolvedPhysicsPlausibilitySummary.offenders,
        }
      : null,
    physicsPreflightLoading: isPhysicsPreflightLoading,
    physicsActionStatusByKey,
    onOpenGeneratePhysicsDialog: handleOpenGeneratePhysicsDialog,
    physicsDeltaSummary: inertialMassDeltaSummary
      ? {
          changedLinkCount: inertialMassDeltaSummary.changedLinkCount,
          totalMassBeforeKg: inertialMassDeltaSummary.totalMassBeforeKg,
          totalMassAfterKg: inertialMassDeltaSummary.totalMassAfterKg,
          totalMassDeltaKg: inertialMassDeltaSummary.totalMassDeltaKg,
          largestChanges: inertialMassDeltaSummary.largestChanges,
        }
      : null,
    onGeneratePhysics: handleGeneratePhysicsDraft,
    onGenerateVoxelPhysics: handleGenerateVoxelPhysicsDraft,
    onGenerateRegularizedPhysics: handleGenerateRegularizedPhysicsDraft,
    repairOrientationLabel: canAlignOrientation ? "Fix Frame" : "Export Cleanup",
    repairOrientationSummary: canAlignOrientation
      ? "Align the robot to a stable Z-up frame when the frame policy says it is safe."
      : "Only needed when you want a cleaned canonical export.",
    onRepairOrientation: canAlignOrientation ? handleAlignOrientation : undefined,
    repairOrientationDisabled: false,
    advancedPrimaryActionLabel: canPreviewBakeVisualTransforms
      ? "Create Clean Export Draft"
      : null,
    onRunAdvancedPrimaryAction: canPreviewBakeVisualTransforms
      ? handleCaptureCanonicalSynthesis
      : undefined,
    advancedSecondaryActionLabel: canPreviewBakeVisualTransforms ? "Bake Meshes For Export" : null,
    onRunAdvancedSecondaryAction: canPreviewBakeVisualTransforms
      ? handlePreviewBakeVisualTransforms
      : undefined,
    synthesisRobotName: canonicalSynthesisPreview?.preview.robotName ?? null,
    synthesisRootLinkName: canonicalSynthesisPreview?.preview.rootLinkName ?? null,
    synthesisLinkCount: canonicalSynthesisPreview?.preview.linkCount ?? 0,
    synthesisJointCount: canonicalSynthesisPreview?.preview.jointCount ?? 0,
    synthesisInferredUpLabel: canonicalSynthesisSupportLabel,
    synthesisConfidence: canonicalSynthesisPreview?.preview.supportPlane.confidence ?? null,
    synthesisSupportEvidence: canonicalSynthesisPreview?.preview.supportPlane.evidence ?? null,
    synthesisFallbackReason:
      canonicalSynthesisPreview?.preview.supportPlane.success === false
        ? canonicalSynthesisPreview.preview.supportPlane.fallbackReason
        : null,
    synthesisSampleJoints: canonicalSynthesisPreview?.preview.sampleJoints ?? [],
    onClearSynthesisPreview: canonicalSynthesisPreview
      ? handleClearCanonicalSynthesisPreview
      : undefined,
    stagedEntryCount: bakePreviewStats?.entryCount ?? 0,
    stagedMeshBackedEntryCount: bakePreviewStats?.meshBackedEntryCount ?? 0,
    stagedLinkNames: bakePreviewStats?.linkNames ?? [],
    onClearStagedAction: bakePreviewSession ? handleClearBakePreviewSession : undefined,
    onClearPhysicsDraft: inertialSynthesisSession ? handleClearInertialSynthesisSession : undefined,
  };

  const povCamerasOverlayProps: PageLayoutProps["povCamerasOverlayProps"] = {
    open: isPovCamerasOverlayOpen,
    cameras,
    selectedCameraId,
    onClose: () => setIsPovCamerasOverlayOpen(false),
  };

  const creationDialogsProps: PageLayoutProps["creationDialogsProps"] = {
    objectCreatorOpen,
    objectCreatorType,
    openObjectCreator,
    closeObjectCreator,
    robotBoundingBox,
    isCameraCreatorOpen,
    onCameraCreatorOpenChange: setIsCameraCreatorOpen,
    availableJoints,
    robot,
    isCameraUploadOpen,
    onCameraUploadOpenChange: setIsCameraUploadOpen,
  };

  const nativeJoints = useNativeRobotStructureStore(state => state.structure?.joints);
  const activeMotionSourceIdentity = nativeRobotSource
    ? `${nativeRobotSource.format}:${nativeRobotSource.primaryPath}`
    : activeUrdfPath ?? (urdfFile ? urdfFile.name.replace(/^viz-/, "") : null);
  const motionSourceIdentity = nativeRobotSource
    ? activeMotionSourceIdentity!
    : `URDF:${activeMotionSourceIdentity ?? ""}`;
  const previousMotionSourceIdentity = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = previousMotionSourceIdentity.current;
    if (previous !== undefined && previous !== null && previous !== activeMotionSourceIdentity) {
      useViewerPlaybackStore.getState().clearAnimation();
    }
    previousMotionSourceIdentity.current = activeMotionSourceIdentity;
  }, [activeMotionSourceIdentity]);
  const engine = useWaypointRecorder(Boolean(nativeRobotSource), motionSourceIdentity);
  const motionJoints = useMemo(() => nativeRobotSource ? nativeJoints ?? [] :
    availableJoints.map(name => ({
      name, path: name, lowerLimit: jointLimits[name]?.lower, upperLimit: jointLimits[name]?.upper,
    })), [nativeRobotSource, nativeJoints, availableJoints, jointLimits]);
  const waypointRecorderContext = useMemo(
    () => ({
      motionJoints, engine,
      buildWorldEnvelope: () => buildCurrentWorldSceneRegistryEnvelope(),
      worldObjectIds: objects.map((object) => object.id).filter((id): id is string => Boolean(id)),
      robotUrdf: vizUrdfContent ?? null,
      robotLinks: availableLinks,
    }),
    [motionJoints, engine, buildCurrentWorldSceneRegistryEnvelope, objects, vizUrdfContent, availableLinks]
  );

  const { pageLayoutProps, viewerLayoutProps } = useIndexPageLayoutProps({
    isLoading,
    topNavBarProps,
    urdfStatusBannerProps,
    loadIssuesPanelProps,
    healthActionPanelProps,
    povCamerasOverlayProps,
    creationDialogsProps,
    workspaceMode,
    assemblyInspector,
    assemblyHasPhysicalContact,
    assemblyContactPairCount: assemblyContactPairs.length,
    assemblyProposalRequested,
    onRequestAssemblyProposal: handleRequestAssemblyProposal,
    substitutionSession,
    onApplySubstitution: handleApplySubstitution,
    availableJoints,
    availableLinks,
    cameraCount: cameras.length,
    jointLimits,
    jointAxes,
    originalJointAxes,
    originalUrdfContent,
    vizUrdfContent,
    onJointChange: handleJointChange,
    onJointSelect: setSelectedJoint,
    selectedJoint,
    onVizUrdfChange: (content: string) => {
      if (convertedWorkspace.current) {
        pendingPose.current = useJointStore.getState().jointValues;
      }
      handleVizUrdfChange(content);
    },
    onJointAxisChange: handleJointAxisChange,
    onJointOriginChange: handleJointOriginChange,
    onResetAxis: handleResetAxis,
    onJointTypeChange: handleJointTypeChange,
    onJointNameChange: handleJointNameChange,
    onDeleteJoint: handleDeleteJointAndClearSelection,
    deletedJoints,
    getExportUrdfContent: getResolvedExportUrdfContent,
    sidebarWidth,
    isSidebarCollapsed,
    onToggleSidebarCollapse: handleSidebarToggle,
    meshFiles,
    leftSidebarTopPanelHeight,
    onLeftSidebarVerticalResizeStart: handleLeftSidebarVerticalResizeStart,
    onCollisionVisibilityChange: setCollisionVisibility,
    rotationPlaneVisible,
    handleFrameChange,
    onFixMissingMeshRefs: handleFixMeshPaths,
    onUrdfEditorToggle: setShowUrdfEditor,
    showUrdfEditor,
    onSidebarResizeStart: handleSidebarResizeStart,
    urdfBasePath,
    packageRoots,
    workspaceTransfer,
    isRightSidebarCollapsed,
    rightSidebarWidth,
    urdfEditorSplitView,
    urdfContentVersion,
    assemblyIssueReportUrl,
    assemblyPrimaryModel,
    urdfFile,
    assemblySecondaryModels,
    urdfAnalysis,
    hoveredJoint,
    hoveredLink,
    selectedLink,
    jointValues,
    collisionVisibility,
    collisionsVisible,
    collisionSimplifyLinks,
    collisionMergedLinks,
    inertialVisualization,
    simulationPrepPanelOpen: showHealthActionPanel,
    simulationPrepResetPoseRequestKey,
    simulationPrepRobotMirrorVisualization: activeSimulationPrepRobotMirrorVisualization,
    simulationPrepRobotMirrorDeemphasizedLinkNames:
      showHealthActionPanel ? robotMirrorVisualizationState.deemphasizedVisualizationLinkNames : [],
    simulationPrepSymmetryVisualization: activeSimulationPrepSymmetryVisualization,
    simulationPrepSymmetryOverlayCenterMode: repeatedInertiaSymmetryCenterMode,
    urdfViewMode,
    endEffectorLink,
    setUrdfEditorSplitView,
    setUrdfViewMode,
    setIsPlaying,
    setHasAnimationFrames,
    setRobotBoundingBox,
    robot,
    setRobot,
    onIkApplied: handleIkApplied,
    ikDragSuppressed: false,
    onLinkSelect: setSelectedLink,
    onJointHover: setHoveredJoint,
    onLinkHover: setHoveredLink,
    onRobotJointsLoaded: handleRobotJointsLoaded,
    updateUrdfFile: updateUrdfFileWithCollaboration,
    onInertiaReliabilityChange: setInertiaReliability,
    thumbnailMode,
    nativeRobotSource,
    onConvertNativeToUrdf: handleConvertNativeToUrdf,
    onDuplicateAssemblyRobot: handleDuplicateAssemblyRobot,
    rightSidebarCollapsed: isRightSidebarCollapsed,
    onJointLimitsChange: handleJointLimitsChange,
    onJointLinkChange: handleJointLinkChange,
    onJointVelocityChange: handleJointVelocityChange,
    onJointEffortChange: handleJointEffortChange,
    angleUnit,
    onAngleUnitChange: setAngleUnit,
    onMaterialChange: handleMaterialChange,
    onLinkNameChange: handleLinkNameChange,
    onCollisionSimplifyLinksChange: setCollisionSimplifyLinks,
    onCollisionMergedLinksChange: setCollisionMergedLinks,
    endEffectorCandidates,
    onMarkAsEndEffector: setEndEffectorLink,
    onGenerateInertialDraft: handleGenerateInertialDraft,
    voxelDerivedInertialLinks: inertialSynthesisSummary?.voxelFallbackLinkNames ?? [],
    onRightSidebarResizeStart: handleRightSidebarResizeStart,
    onToggleRightSidebarCollapse: handleRightSidebarToggle,
  });
  const viewerDraftPreview = useMemo(
    () =>
      resolveViewerDraftPreview({
        baseUrdfFile: urdfFile,
        baseUrdfAnalysis: urdfAnalysis,
        baseVizUrdfContent: vizUrdfContent,
        bakeDraftContent: bakePreviewSession?.stagedContent,
        canonicalDraftContent: canonicalSynthesisPreview?.draftContent,
        inertialDraftContent: inertialSynthesisSession?.draftContent,
        createUrdfFile,
      }),
    [
      bakePreviewSession?.stagedContent,
      canonicalSynthesisPreview?.draftContent,
      createUrdfFile,
      inertialSynthesisSession?.draftContent,
      urdfAnalysis,
      urdfFile,
      vizUrdfContent,
    ]
  );
  const pageLayoutWithViewerDraft = {
    ...pageLayoutProps,
    viewerLayoutProps: {
      ...pageLayoutProps.viewerLayoutProps,
      urdfFile: viewerDraftPreview.urdfFile,
      urdfAnalysis: viewerDraftPreview.urdfAnalysis,
      vizUrdfContent: viewerDraftPreview.vizUrdfContent,
      motionDock: <MotionDock context={waypointRecorderContext} />,
    },
  };

  const { thumbnailViewerProps } = useIndexViewerProps({
    viewerLayoutProps: pageLayoutWithViewerDraft.viewerLayoutProps,
  });

  const gatedModeView = (
    <IndexModeGate
      demoMode={DEMO_MODE}
      hasLoadedFiles={hasEnteredWorkspace}
      isAttachingIluSession={isAttachingIluSession || isAttachingIluAssembly}
      loadFilesFromFolderWithFreshCameras={loadFilesFromFolderWithFreshCameras}
      onLoadGitHubSource={handleLoadGitHubSource}
      onLoadUrlSource={handleLoadUrlSource}
      onOpenUsdSource={handleOpenUsdSource}
      onNativeRobotSelected={handleNativeRobotSelected}
      onImportWorldLayout={handleImportWorldLayoutFromEntry}
      onOpenWorldOnlyWorkspace={handleOpenWorldOnlyWorkspace}
      onPlayDemoMotion={handlePlayDemoMotion}
      thumbnailMode={thumbnailMode}
      thumbnailViewerProps={thumbnailViewerProps}
      urdfContentVersion={urdfContentVersion}
      localDraftRecovery={localDraftRecovery}
      nativeDraftRecovery={
        nativeRecoveryDraft
          ? {
              label: nativeRecoveryDraft.label,
              format: nativeRecoveryDraft.format,
              savedAt: nativeRecoveryDraft.savedAt,
              onRecover: recoverNativeRobot,
              onDiscard: discardNativeRobotDraft,
            }
          : undefined
      }
      FolderUploadScreen={CoreFolderUploadScreen}
    />
  );

  if (resuming && !hasEnteredWorkspace) {
    return <div className="flex min-h-screen"><LoadingScreen message="Restoring robot…" /></div>;
  }
  if (!hasEnteredWorkspace || thumbnailMode) {
    return gatedModeView;
  }
  return (
    <>
      <PageLayout {...pageLayoutWithViewerDraft} />
      <IndexWorldDialogs
        show={workspaceModeUi.showWorldDialogs}
        worldRegistryOpen={worldRegistryOpen}
        onWorldRegistryOpenChange={setWorldRegistryOpen}
        worldRegistryEntries={worldRegistryEntries}
        worldRegistryFilterText={worldRegistryFilterText}
        onWorldRegistryFilterTextChange={setWorldRegistryFilterText}
        worldRegistryLoading={worldRegistryLoading}
        onRefreshWorldRegistry={refreshWorldRegistry}
        onLoadWorldScenePackage={handleLoadWorldScenePackageFromRegistry}
        worldPublishDialogOpen={worldPublishDialogOpen}
        onWorldPublishDialogOpenChange={setWorldPublishDialogOpen}
        publishTargetLabel={publishTargetLabel}
        worldPublishDraft={worldPublishDraft}
        onWorldPublishDraftChange={setWorldPublishDraft}
        onSubmitWorldPublishDialog={handleSubmitWorldPublishDialog}
        isPublishingWorldPackage={isPublishingWorldPackage}
        worldLayoutImportDialogOpen={worldLayoutImportDialogOpen}
        onWorldLayoutImportDialogOpenChange={setWorldLayoutImportDialogOpen}
        worldLayoutImportUrlDraft={worldLayoutImportUrlDraft}
        onWorldLayoutImportUrlDraftChange={setWorldLayoutImportUrlDraft}
        onImportWorldLayoutFromLinkDialog={handleImportWorldLayoutFromLinkDialog}
        onImportWorldLayoutFromFileDialog={handleImportWorldLayoutFromFileDialog}
        onImportWorldLayoutFromFolderDialog={handleImportWorldLayoutFromFolderDialog}
        onImportDefaultWorldLayoutFromDialog={handleImportDefaultWorldLayoutFromDialog}
        onImportDemoWorldLayoutFromDialog={handleImportDemoWorldLayoutFromDialog}
        isImportingWorldLayout={isImportingWorldLayout}
        worldRolloutReviewOpen={worldRolloutReviewOpen}
        worldRolloutReview={worldRolloutReview}
        onWorldRolloutReviewOpenChange={setWorldRolloutReviewOpen}
        scenariosDialogOpen={scenariosDialogOpen}
        onScenariosDialogOpenChange={setScenariosDialogOpen}
        waypointRecorderOpen={waypointRecorderOpen}
        onWaypointRecorderOpenChange={setWaypointRecorderOpen}
        waypointRecorderContext={waypointRecorderContext}
      />
    </>
  );
};

export default Index;
