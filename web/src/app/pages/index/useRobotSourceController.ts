import { useCallback, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { toast } from "sonner";

import {
  addRecentRobotSource,
  CORE_FOLDER_UPLOAD_SCREEN_PARAMS,
  deriveLocalSourceLabel,
  deriveSourceLabel,
  fileListToArray,
  readRecentRobotSources,
  readStoredString,
  recentRobotSourceKey,
  removeRecentRobotSource as removeStoredRecentRobotSource,
  writeStoredString,
  type RecentRobotSource,
} from "@/app/pages/index/coreFolderUploadScreenState";
import { discoverGitHubRobots, type RobotChoice } from "@/features/urdf/github/iluGitHubImport";
import { readUnknownErrorMessage } from "@/shared/lib/errorMessages";
import type { SourceEntryActions } from "@/app/pages/index/sourceEntryTypes";
import type { NativeRobotFormat } from "@/features/layout/page/NativeRobotViewer";

type StagedRobotSource = {
  label: string;
  recentKey?: string;
  path?: string;
  kind: "local" | "github" | "url";
  load: () => Promise<void>;
};

type UseRobotSourceControllerParams = {
  onFolderSelected: SourceEntryActions["onFolderSelected"];
  onGitHubSelected: SourceEntryActions["onGitHubSelected"];
  onUrlSelected: SourceEntryActions["onUrlSelected"];
  onOpenUsdSelected: SourceEntryActions["onOpenUsdSelected"];
  onNativeRobotSelected?: SourceEntryActions["onNativeRobotSelected"];
  shouldPreserveCameras: () => boolean;
};

const isUsableRobotFile = (file: File): boolean =>
  file.size > 0 || /\.(urdf|xacro|xml|mjcf|usd|usda|usdc|usdz)$/i.test(file.name);

const filePath = (file: File): string =>
  (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;

const normalizeRemoteSourceUrl = (value: string): string =>
  value.trim().split("\\_").join("_");

const detectNativeRobot = async (
  files: File[]
): Promise<{ format: NativeRobotFormat; primaryPath: string } | null> => {
  // Each exported pose adds ".pose" to the name of its source layer.
  // Prefer the outermost export when its source layers are in the same folder.
  const poseLayers = files.filter((file) => /\.pose\.usda$/i.test(file.name));
  const poseSources = new Set(poseLayers.map((file) => filePath(file).replace(/\.pose\.usda$/i, ".usda")));
  const usd = poseLayers.find((file) => !poseSources.has(filePath(file)))
    ?? files.find((file) => /\.(usd|usda|usdc|usdz)$/i.test(file.name));
  if (usd) return { format: "USD", primaryPath: filePath(usd) };
  const xmlFiles = files.filter((file) => /\.(xml|mjcf)$/i.test(file.name));
  for (const file of xmlFiles) {
    const text = await file.text();
    if (/<mujoco(?:\s|>)/i.test(text)) return { format: "MJCF", primaryPath: filePath(file) };
  }
  return null;
};

const normalizeGitHubRepositoryInput = (value: string): string | null => {
  const candidate = value.trim();
  if (/^[\w.-]+\/[\w.-]+(?:\/.*)?$/.test(candidate) && !candidate.includes("://")) {
    return `https://github.com/${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    return parsed.hostname.toLowerCase() === "github.com" ? parsed.toString() : null;
  } catch {
    return null;
  }
};

export const useRobotSourceController = ({
  onFolderSelected,
  onGitHubSelected,
  onUrlSelected,
  onOpenUsdSelected,
  onNativeRobotSelected,
  shouldPreserveCameras,
}: UseRobotSourceControllerParams) => {
  const stagedRobotRef = useRef<StagedRobotSource | null>(null);
  const scanRevision = useRef(0);
  const [repository, setRepository] = useState<{ url: string; choices: RobotChoice[] } | null>(null);
  const [scanError, setScanError] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [githubUrdfPath, setGithubUrdfPath] = useState("");
  const [urlSource, setUrlSource] = useState("");
  const [robotSourceDropActive, setRobotSourceDropActive] = useState(false);
  const [assetProgress, setAssetProgress] = useState<string | null>(null);
  const [isLoadingGithub, setIsLoadingGithub] = useState(false);
  const [isLoadingUrl, setIsLoadingUrl] = useState(false);
  const [loadedRobotName, setLoadedRobotName] = useState<string | null>(null);
  const [stagedRobot, setStagedRobot] = useState<StagedRobotSource | null>(null);
  const [lastLocalFolder, setLastLocalFolder] = useState<string | null>(() =>
    readStoredString(CORE_FOLDER_UPLOAD_SCREEN_PARAMS.lastLocalRobotSourceStorageKey)
  );
  const [recentRobotSources, setRecentRobotSources] = useState<RecentRobotSource[]>(() =>
    readRecentRobotSources(CORE_FOLDER_UPLOAD_SCREEN_PARAMS.recentRobotSourcesStorageKey)
  );

  const stageRobot = useCallback((source: StagedRobotSource): void => {
    scanRevision.current += 1;
    setIsLoadingUrl(false);
    setScanError("");
    if (source.kind !== "github") setRepository(null);
    stagedRobotRef.current = source;
    setStagedRobot(source);
    setLoadedRobotName(null);
    toast.success(`Selected ${source.label} for setup.`);
  }, []);

  const loadRobotFiles = useCallback(
    async (files: File[], label: string): Promise<void> => {
      if (files.length === 0) {
        toast.error("No robot files were selected.");
        return;
      }
      const nativeRobot = await detectNativeRobot(files);
      if (nativeRobot && onNativeRobotSelected) {
        await onNativeRobotSelected(files, nativeRobot.primaryPath, nativeRobot.format);
        setLoadedRobotName(label);
        return;
      }
      await onFolderSelected(files, { preserveCameras: shouldPreserveCameras() });
      setLoadedRobotName(label);
    },
    [onFolderSelected, onNativeRobotSelected, shouldPreserveCameras]
  );

  const stageLocalRobotFiles = useCallback(
    (files: File[]): void => {
      const usableFiles = files.filter(isUsableRobotFile);
      if (usableFiles.length === 0) {
        toast.error("No robot files were selected.");
        return;
      }
      const label = deriveLocalSourceLabel(usableFiles);
      setLastLocalFolder(label);
      writeStoredString(CORE_FOLDER_UPLOAD_SCREEN_PARAMS.lastLocalRobotSourceStorageKey, label);
      stageRobot({
        label,
        kind: "local",
        load: async () => loadRobotFiles(usableFiles, label),
      });
    },
    [loadRobotFiles, stageRobot]
  );

  const handleFolderSelect = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      stageLocalRobotFiles(fileListToArray(event.currentTarget.files));
      event.currentTarget.value = "";
    },
    [stageLocalRobotFiles]
  );

  const handleRobotSourceDrop = useCallback(
    (event: DragEvent<HTMLDivElement>): void => {
      event.preventDefault();
      event.stopPropagation();
      setRobotSourceDropActive(false);
      stageLocalRobotFiles(fileListToArray(event.dataTransfer.files));
    },
    [stageLocalRobotFiles]
  );

  const rememberRecentRobotSource = useCallback((source: RecentRobotSource): void => {
    setRecentRobotSources(
      addRecentRobotSource(CORE_FOLDER_UPLOAD_SCREEN_PARAMS.recentRobotSourcesStorageKey, source)
    );
  }, []);

  const stageGithubRobotSource = useCallback(
    (repoUrl: string, urdfPath: string): void => {
      const label = deriveSourceLabel(urdfPath || repoUrl, "GitHub robot");
      const source = { kind: "github" as const, repoUrl, urdfPath: urdfPath || undefined };
      stageRobot({
        label,
        recentKey: recentRobotSourceKey(source),
        kind: "github",
        path: urdfPath,
        load: async () => {
          setIsLoadingGithub(true);
          try {
            await onGitHubSelected({
              repoUrl, urdfPath: urdfPath || undefined,
              onProgress: (completed, total) => setAssetProgress(
                completed < total ? `Downloading files ${completed} / ${total}` : "Preparing robot…"
              ),
            });
            setLoadedRobotName(label);
            rememberRecentRobotSource(source);
          } finally {
            setAssetProgress(null);
            setIsLoadingGithub(false);
          }
        },
      });
    },
    [onGitHubSelected, rememberRecentRobotSource, stageRobot]
  );

  const scanRepository = useCallback(async (url: string) => {
    const revision = ++scanRevision.current;
    setRepository(null);
    setScanError("");
    setStagedRobot(null);
    stagedRobotRef.current = null;
    setLoadedRobotName(null);
    setIsLoadingUrl(true);
    try {
      const choices = await discoverGitHubRobots(url);
      if (revision !== scanRevision.current) return;
      if (choices.length === 1) {
        stageGithubRobotSource(url, choices[0].path);
        return true;
      }
      setRepository({ url, choices });
    } catch (error) {
      if (revision === scanRevision.current) {
        setScanError(readUnknownErrorMessage(error, "Could not scan this GitHub repository."));
      }
    } finally {
      if (revision === scanRevision.current) setIsLoadingUrl(false);
    }
  }, [stageGithubRobotSource]);

  const stageGithubRobot = useCallback(
    (event?: FormEvent<HTMLFormElement>): void => {
      event?.preventDefault();
      const repoUrl = githubUrl.trim();
      if (!repoUrl) {
        toast.error("Paste a GitHub repository link first.");
        return;
      }
      if (githubUrdfPath.trim()) stageGithubRobotSource(repoUrl, githubUrdfPath.trim());
      else void scanRepository(repoUrl);
    },
    [githubUrl, githubUrdfPath, stageGithubRobotSource, scanRepository]
  );

  const stageUrlRobotSource = useCallback(
    (url: string) => {
      const normalizedUrl = normalizeRemoteSourceUrl(url);
      const githubRepositoryUrl = normalizeGitHubRepositoryInput(normalizedUrl);
      if (githubRepositoryUrl) {
        return scanRepository(githubRepositoryUrl);
      }
      const label = deriveSourceLabel(normalizedUrl, "Remote robot");
      stageRobot({
        label,
        kind: "url",
        recentKey: recentRobotSourceKey({ kind: "url", url: normalizedUrl }),
        load: async () => {
          setIsLoadingUrl(true);
          try {
            const isOpenUsd = (() => {
              try {
                const parsed = new URL(normalizedUrl);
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
            })();
            if (isOpenUsd) {
              await onOpenUsdSelected(normalizedUrl);
            } else {
              await onUrlSelected(normalizedUrl);
            }
            setLoadedRobotName(label);
            rememberRecentRobotSource({ kind: "url", url: normalizedUrl });
          } finally {
            setIsLoadingUrl(false);
          }
        },
      });
      return true;
    },
    [scanRepository, onOpenUsdSelected, onUrlSelected, rememberRecentRobotSource, stageRobot]
  );

  const stageUrlRobot = useCallback(
    (event?: FormEvent<HTMLFormElement>) => {
      event?.preventDefault();
      const url = urlSource.trim();
      if (!url) {
        toast.error("Paste a repository name, GitHub URL, or robot file URL first.");
        return;
      }
      return stageUrlRobotSource(url);
    },
    [stageUrlRobotSource, urlSource]
  );

  const stageRecentRobotSource = useCallback(
    (sourceKey: string): void => {
      const source = recentRobotSources.find(
        (candidate) => recentRobotSourceKey(candidate) === sourceKey
      );
      if (!source) return;
      if (source.kind === "github") {
        setRepository(null);
        setUrlSource(source.repoUrl);
        setGithubUrl(source.repoUrl);
        setGithubUrdfPath(source.urdfPath ?? "");
        if (source.urdfPath) stageGithubRobotSource(source.repoUrl, source.urdfPath);
        else void scanRepository(source.repoUrl);
        return;
      }
      setUrlSource(source.url);
      stageUrlRobotSource(source.url);
    },
    [recentRobotSources, scanRepository, stageGithubRobotSource, stageUrlRobotSource]
  );

  const removeRecentRobotSource = useCallback((sourceKey: string): void => {
    setRecentRobotSources(
      removeStoredRecentRobotSource(
        CORE_FOLDER_UPLOAD_SCREEN_PARAMS.recentRobotSourcesStorageKey,
        sourceKey
      )
    );
  }, []);

  const clearLastLocalFolder = useCallback((): void => {
    setLastLocalFolder(null);
    writeStoredString(CORE_FOLDER_UPLOAD_SCREEN_PARAMS.lastLocalRobotSourceStorageKey, null);
  }, []);

  const loadStagedRobot = useCallback(async (): Promise<boolean> => {
    const robotSource = stagedRobotRef.current;
    if (!robotSource) {
      return false;
    }
    await robotSource.load();
    setStagedRobot(null);
    stagedRobotRef.current = null;
    return true;
  }, []);

  return {
    clearLastLocalFolder,
    githubUrl,
    githubUrdfPath,
    handleFolderSelect,
    handleRobotSourceDrop,
    assetProgress,
    isLoadingGithub,
    isLoadingUrl,
    lastLocalFolder,
    loadedRobotName,
    loadStagedRobot,
    recentRobotSources,
    removeRecentRobotSource,
    robotSourceDropActive,
    setGithubUrl,
    setGithubUrdfPath,
    setRobotSourceDropActive,
    repository,
    scanError,
    closeRepository: () => setRepository(null),
    selectRepositoryRobot: (path: string) => {
      if (!repository) return;
      setRepository(null);
      stageGithubRobotSource(repository.url, path);
    },
    setUrlSource: (value: string) => {
      setUrlSource(value);
      scanRevision.current += 1;
      setRepository(null);
      setScanError("");
      setIsLoadingUrl(false);
      if (stagedRobotRef.current?.kind !== "local") {
        stagedRobotRef.current = null;
        setStagedRobot(null);
        setLoadedRobotName(null);
      }
    },
    pasteUrl: (value: string) => {
      const url = normalizeGitHubRepositoryInput(normalizeRemoteSourceUrl(value));
      if (!url) return false;
      setUrlSource(value);
      void scanRepository(url);
      return true;
    },
    stageGithubRobot,
    stageLocalRobotFiles,
    stageRecentRobotSource,
    stageUrlRobot,
    stagedRobot,
    urlSource,
  };
};
