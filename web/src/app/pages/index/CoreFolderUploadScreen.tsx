import {
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  Bot,
  Camera,
  Check,
  Globe,
  Loader2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { readUnknownErrorMessage } from "@/shared/lib/errorMessages";
import { useGPUMode } from "@/shared/hooks/use-gpu-mode";
import { useCameraStore } from "@/shared/store/useCameraStore";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import {
  LocalSourceButtons,
  RecentLinkPanel,
  RemoteSourceInput,
  SourcePanel,
} from "@/app/pages/index/coreFolderUploadScreenParts";
import {
  CORE_FOLDER_UPLOAD_SCREEN_PARAMS,
  toRecentLinkEntries,
  toRecentRobotSourceEntries,
} from "@/app/pages/index/coreFolderUploadScreenState";
import type { SourceEntryActions } from "@/app/pages/index/sourceEntryTypes";
import { useCameraConfigSourceController } from "@/app/pages/index/useCameraConfigSourceController";
import { useRobotSourceController } from "@/app/pages/index/useRobotSourceController";
import { useWorldLayoutSourceController } from "@/app/pages/index/useWorldLayoutSourceController";

type CoreFolderUploadScreenProps = SourceEntryActions;

const isHuggingFaceOpenUsdUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value.trim().split("\\_").join("_"));
    return (
      parsed.hostname.toLowerCase().endsWith("huggingface.co") &&
      parsed.pathname.startsWith("/datasets/") &&
      /\/(blob|tree|resolve)\//.test(parsed.pathname) &&
      (/\.(usd|usda|usdc|usdz)$/i.test(parsed.pathname) ||
        /\/tree\/[^/]+\/.+/.test(parsed.pathname))
    );
  } catch {
    return false;
  }
};

export const CoreFolderUploadScreen = ({
  nativeDraftRecovery,
  localDraftRecovery,
  onFolderSelected,
  onGitHubSelected,
  onUrlSelected,
  onOpenUsdSelected,
  onNativeRobotSelected,
  onPlayDemoMotion,
  onImportWorldLayout,
  onOpenWorldOnlyWorkspace,
}: CoreFolderUploadScreenProps) => {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const worldLayoutFolderInputRef = useRef<HTMLInputElement | null>(null);
  const cameraConfigFileInputRef = useRef<HTMLInputElement | null>(null);
  const { gpuMode, setGPUMode } = useGPUMode();
  const cameras = useCameraStore((state) => state.cameras);
  const loadCameras = useCameraStore((state) => state.loadCameras);
  const clearCameras = useCameraStore((state) => state.clearCameras);
  const removeCamera = useCameraStore((state) => state.removeCamera);
  const [isLoadingSetup, setIsLoadingSetup] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const shouldPreserveCamerasForRobotLoad = useCallback(
    () => useCameraStore.getState().cameras.length > 0,
    []
  );
  const {
    clearLastLocalFolder,
    handleFolderSelect,
    handleRobotSourceDrop,
    isLoadingUrl,
    lastLocalFolder,
    loadedRobotName,
    loadStagedRobot,
    pasteUrl,
    repository,
    scanError,
    selectRepositoryRobot,
    recentRobotSources,
    removeRecentRobotSource,
    robotSourceDropActive,
    setRobotSourceDropActive,
    setUrlSource,
    stageRecentRobotSource,
    stageUrlRobot,
    stagedRobot,
    urlSource,
  } = useRobotSourceController({
    onFolderSelected,
    onGitHubSelected,
    onUrlSelected,
    onOpenUsdSelected,
    onNativeRobotSelected,
    shouldPreserveCameras: shouldPreserveCamerasForRobotLoad,
  });
  const {
    cameraConfigUrl,
    cameraSourceDropActive,
    clearLastLocalCameraConfig,
    handleCameraConfigFileSelect,
    handleCameraSourceDrop,
    isLoadingCameraConfig,
    lastLocalCameraConfig,
    loadCameraConfigFromUrl,
    recentCameraConfigs,
    removeRecentCameraConfig,
    setCameraConfigUrl,
    setCameraSourceDropActive,
  } = useCameraConfigSourceController({ loadCameras });
  const {
    clearLastLocalWorldLayout,
    handleWorldLayoutFileSelect,
    handleWorldSourceDrop,
    isLoadingWorldLayout,
    lastLocalWorldLayout,
    loadWorldLayoutFromUrl,
    loadedWorldLayoutName,
    recentWorldLayouts,
    removeRecentWorldLayout,
    setWorldLayoutUrl,
    setWorldSourceDropActive,
    worldLayoutUrl,
    worldSourceDropActive,
  } = useWorldLayoutSourceController({ onImportWorldLayout });

  const logoUrl = `${import.meta.env.BASE_URL}assets/urdf-studio-logo.png`;
  const entryLoadInteractionsDisabled = isLoadingSetup;
  const hasSetupSelection = Boolean(stagedRobot) || Boolean(loadedWorldLayoutName);
  const loadedCameraSummary = useMemo(
    () => (cameras.length === 1 ? "1 camera" : `${cameras.length} cameras`),
    [cameras.length]
  );

  const handlePlayDemoMotionClick = useCallback((): void => {
    void onPlayDemoMotion();
  }, [onPlayDemoMotion]);

  const handleLoadSetup = useCallback(async (): Promise<void> => {
    if (!stagedRobot) {
      if (!loadedWorldLayoutName) {
        toast.error("Select a robot source or load a world layout before loading setup.");
        return;
      }
      onOpenWorldOnlyWorkspace();
      toast.success("Setup loaded.");
      return;
    }
    setIsLoadingSetup(true);
    try {
      await loadStagedRobot();
      if (worldLayoutUrl.trim() && !loadedWorldLayoutName) {
        await loadWorldLayoutFromUrl(worldLayoutUrl);
      }
      toast.success("Setup loaded.");
    } catch (error) {
      toast.error(readUnknownErrorMessage(error, "Could not load the selected robot."));
    } finally {
      setIsLoadingSetup(false);
    }
  }, [
    loadStagedRobot,
    loadWorldLayoutFromUrl,
    loadedWorldLayoutName,
    onOpenWorldOnlyWorkspace,
    stagedRobot,
    worldLayoutUrl,
  ]);

  const handleGPUModeToggle = useCallback(
    (checked: boolean): void => {
      setGPUMode(checked ? "high" : "low");
    },
    [setGPUMode]
  );

  const renderRobotLoader = () => (
    <SourcePanel
      icon={Bot}
      title="Robot"
      description="Load a robot from a local folder, GitHub or Hugging Face source, or direct URL. URDF, Xacro, MJCF, and OpenUSD are supported."
      infoContent={
        <>
          GitHub and Hugging Face sources are scanned for a robot asset. URDF/Xacro, MJCF/XML, and
          USD/USDA/USDC/USDZ files are recognized automatically; pinned asset URLs are supported.
        </>
      }
      isDropActive={robotSourceDropActive}
      onDropActiveChange={setRobotSourceDropActive}
      onDrop={handleRobotSourceDrop}
    >
      <LocalSourceButtons
        dropHint="Drag a robot package here"
        onBrowse={() => folderInputRef.current?.click()}
      />
      <form onSubmit={stageUrlRobot}>
        <div className="flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Input
            type="text"
            placeholder="owner/repository, GitHub or Hugging Face URL, or robot file URL"
            value={urlSource}
            onPaste={(event) => {
              const value = event.clipboardData.getData("text");
              if (pasteUrl(value)) event.preventDefault();
            }}
            onChange={(event) => setUrlSource(event.target.value)}
            disabled={isLoadingSetup}
            className="min-w-0 flex-1 bg-background/80"
          />
          <Button
            type="submit"
            disabled={isLoadingSetup || isLoadingUrl || !urlSource.trim()}
            size="sm"
            className={CORE_FOLDER_UPLOAD_SCREEN_PARAMS.sourceButtonClass}
          >
            {isLoadingUrl ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Globe className="mr-1.5 h-3.5 w-3.5" />
            )}
            Load
          </Button>
        </div>
        {isLoadingUrl && <p role="status" className="mt-2 text-xs">Scanning repository…</p>}
        {scanError && <p role="alert" className="mt-2 text-xs text-red-400">{scanError}</p>}
        {repository && (
          <label className="mt-2 block text-xs">
            Robot files ({repository.paths.length})
            <select
              className="mt-1 block w-full min-w-0 rounded border border-border bg-background p-2"
              value={stagedRobot?.path ?? ""}
              onChange={event => selectRepositoryRobot(event.target.value)}
              disabled={isLoadingSetup}
            >
              <option value="" disabled>Choose a robot</option>
              {repository.paths.map(path => <option key={path} value={path}>{path}</option>)}
            </select>
          </label>
        )}
        {isHuggingFaceOpenUsdUrl(urlSource) ? (
          <p className="text-[11px] text-[#ff63d5]">
            Detected: OpenUSD robot · the pinned Hugging Face revision will be preserved
          </p>
        ) : null}
      </form>
      {(stagedRobot || loadedRobotName) && (
        <div className="space-y-2 rounded-md border border-border/70 bg-background/40 p-2.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {loadedRobotName ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Bot className="h-3.5 w-3.5" />
            )}
            <span role="status">
              {isLoadingSetup ? "Loading robot…" : loadedRobotName ? "Loaded Robot" : "Selected Robot"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="max-w-full break-all rounded-md bg-muted px-2 py-1 text-xs text-foreground">
              {stagedRobot?.path || loadedRobotName || stagedRobot?.label}
            </span>
          </div>
        </div>
      )}
      {!isLoadingSetup && !isLoadingUrl && !repository && !scanError && (
        <RecentLinkPanel
          title="Recent Robot Sources"
          selectedKey={stagedRobot?.recentKey}
          emptyLabel="No recent robot sources yet."
          entries={toRecentRobotSourceEntries(recentRobotSources)}
          onLoadEntry={stageRecentRobotSource}
          onRemoveEntry={removeRecentRobotSource}
          lastLocalLabel={lastLocalFolder}
          onBrowseLocal={() => folderInputRef.current?.click()}
          onClearLocal={clearLastLocalFolder}
        />
      )}
      {nativeDraftRecovery || localDraftRecovery ? (
        <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">Previous work available</p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowRecovery((visible) => !visible)}
              aria-expanded={showRecovery}
            >
              {showRecovery ? "Hide" : "Review"}
            </Button>
          </div>
          {stagedRobot && (
            <p className="text-xs text-muted-foreground">
              Load Setup opens the selected source. Review your previous work to recover edits.
            </p>
          )}
          {showRecovery && [localDraftRecovery, nativeDraftRecovery].map(draft => draft && (
            <div key={draft === localDraftRecovery ? "local" : "native"} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">
                {draft.format} · {draft.label}
              </span>
              <span className="flex shrink-0 gap-1">
                <Button type="button" size="sm" onClick={draft.onRecover}>
                  Recover
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={draft.onDiscard}>
                  Discard
                </Button>
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </SourcePanel>
  );

  const renderCameraSetupLoader = () => (
    <SourcePanel
      icon={Camera}
      title="Camera"
      description="Load a camera JSON/YAML with name, parent joint, pose, and intrinsics."
      isDropActive={cameraSourceDropActive}
      onDropActiveChange={setCameraSourceDropActive}
      onDrop={handleCameraSourceDrop}
    >
      <LocalSourceButtons
        dropHint="Drag a camera config here"
        onBrowse={() => cameraConfigFileInputRef.current?.click()}
      />
      <RemoteSourceInput
        inputPlaceholder="https://.../camera-config.json"
        inputValue={cameraConfigUrl}
        onInputValueChange={setCameraConfigUrl}
        onLoadRemote={() => loadCameraConfigFromUrl(cameraConfigUrl)}
        loadDisabled={isLoadingCameraConfig || !cameraConfigUrl.trim()}
        isLoading={isLoadingCameraConfig}
        loadIcon="globe"
      />
      {cameras.length > 0 ? (
        <div className="space-y-2 rounded-md border border-border/70 bg-background/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Camera className="h-3.5 w-3.5" />
              <span>Loaded Cameras ({loadedCameraSummary})</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                clearCameras();
                toast.success("Cleared all cameras.");
              }}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {cameras.map((camera) => (
              <div
                key={camera.id}
                className="group flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs text-foreground"
                title={`${camera.name} (${camera.parent_joint})`}
              >
                <span className="max-w-[190px] truncate">{camera.name}</span>
                <span className="text-muted-foreground">·</span>
                <span className="max-w-[150px] truncate text-muted-foreground">
                  {camera.parent_joint}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    removeCamera(camera.id);
                    toast.success(`Removed camera "${camera.name}".`);
                  }}
                  className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-destructive/20 hover:text-destructive"
                  aria-label={`Delete camera ${camera.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <RecentLinkPanel
          title="Recent Camera Configs"
          emptyLabel="No recent camera configs yet."
          entries={toRecentLinkEntries(recentCameraConfigs)}
          onLoadEntry={loadCameraConfigFromUrl}
          onRemoveEntry={removeRecentCameraConfig}
          lastLocalLabel={lastLocalCameraConfig}
          onBrowseLocal={() => cameraConfigFileInputRef.current?.click()}
          onClearLocal={clearLastLocalCameraConfig}
        />
      )}
    </SourcePanel>
  );

  const renderWorldLayoutLoader = () => (
    <SourcePanel
      icon={Globe}
      title="World"
      description="Drag a folder onto this panel, or paste a world link. Public and GitHub file links are supported."
      infoContent={
        <>
          A World is one JSON file describing scene objects, camera(s), and robot pose - plus,
          when a scene needs them, any <code>.glb</code>/<code>.gltf</code>/<code>.stl</code>/
          <code>.dae</code>/<code>.obj</code>/<code>.ply</code> files it references. Drag or browse
          a folder to load the JSON and its assets together; each asset reference resolves by
          relative path, so nothing needs to be hosted anywhere. Full schema:{" "}
          <code>docs/specs/WORLD_FORMAT.md</code>.
        </>
      }
      isDropActive={worldSourceDropActive}
      onDropActiveChange={setWorldSourceDropActive}
      onDrop={handleWorldSourceDrop}
    >
      <LocalSourceButtons
        dropHint="Drag a world folder here"
        onBrowse={() => worldLayoutFolderInputRef.current?.click()}
      />
      <RemoteSourceInput
        inputPlaceholder="https://.../world-layout.json"
        inputValue={worldLayoutUrl}
        onInputValueChange={setWorldLayoutUrl}
        onLoadRemote={() => loadWorldLayoutFromUrl(worldLayoutUrl)}
        loadDisabled={isLoadingWorldLayout || !worldLayoutUrl.trim()}
        isLoading={isLoadingWorldLayout}
        loadIcon="globe"
      />
      {loadedWorldLayoutName ? (
        <div className="space-y-2 rounded-md border border-border/70 bg-background/40 p-2.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Globe className="h-3.5 w-3.5" />
            <span>Loaded World Layout</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="inline-flex items-center rounded-md bg-muted px-2 py-1 text-xs text-foreground">
              {loadedWorldLayoutName}
            </span>
          </div>
        </div>
      ) : (
        <RecentLinkPanel
          title="Recent World Layouts"
          emptyLabel="No recent world layouts yet."
          entries={toRecentLinkEntries(recentWorldLayouts)}
          onLoadEntry={(url) => {
            void loadWorldLayoutFromUrl(url);
          }}
          onRemoveEntry={removeRecentWorldLayout}
          lastLocalLabel={lastLocalWorldLayout}
          onBrowseLocal={() => worldLayoutFolderInputRef.current?.click()}
          onClearLocal={clearLastLocalWorldLayout}
        />
      )}
    </SourcePanel>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-start bg-background px-4 py-6">
      <div className="flex w-full items-start justify-between pb-2">
        <div className="inline-flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {gpuMode === "high" ? "GPU Performance: High" : "GPU Performance: Low"}
          </span>
          <Switch
            checked={gpuMode === "high"}
            onCheckedChange={handleGPUModeToggle}
            className="data-[state=checked]:bg-[#ff63d5]/80"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Button
            onClick={handlePlayDemoMotionClick}
            size="sm"
            className="h-9 min-w-[170px] rounded-md border border-border/70 bg-background/60 px-3 text-xs font-medium text-foreground shadow-none hover:border-border hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="mr-2 inline-flex h-4 w-4 items-center justify-center text-muted-foreground">
              <Play className="h-3.5 w-3.5" />
            </span>
            <span>Play Sample Motion</span>
          </Button>
        </div>
      </div>
      <div className={`w-full ${CORE_FOLDER_UPLOAD_SCREEN_PARAMS.setupEntryWideContainerClass}`}>
        <input
          ref={worldLayoutFolderInputRef}
          type="file"
          {...({ webkitdirectory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
          multiple
          onChange={handleWorldLayoutFileSelect}
          className="hidden"
          aria-label="Select world layout folder"
        />
        <input
          ref={cameraConfigFileInputRef}
          type="file"
          accept=".json,.yaml,.yml,application/json,text/yaml,text/x-yaml"
          onChange={handleCameraConfigFileSelect}
          className="hidden"
          aria-label="Select camera configuration file"
        />
        <input
          ref={folderInputRef}
          type="file"
          {...({ webkitdirectory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
          multiple
          onChange={handleFolderSelect}
          className="hidden"
          aria-label="Select robot simulation files folder"
        />
        <div className="space-y-3 text-center">
          <img
            src={logoUrl}
            alt="URDF Studio"
            className="mx-auto h-32 w-auto object-contain"
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-foreground">Load one or combine different sources.</p>
          <Button
            onClick={() => {
              void handleLoadSetup();
            }}
            disabled={!hasSetupSelection || entryLoadInteractionsDisabled}
            size="sm"
            className={CORE_FOLDER_UPLOAD_SCREEN_PARAMS.launcherActionButtonClass}
          >
            {isLoadingSetup ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <ArrowRight className="mr-2 h-4 w-4" />
            )}
            Load Setup
          </Button>
        </div>
        <div className={CORE_FOLDER_UPLOAD_SCREEN_PARAMS.setupEntryPrimaryGridClass}>
          <div className={CORE_FOLDER_UPLOAD_SCREEN_PARAMS.setupEntryStackClass}>
            {renderRobotLoader()}
            {renderCameraSetupLoader()}
          </div>
          {renderWorldLayoutLoader()}
        </div>
      </div>
    </div>
  );
};
