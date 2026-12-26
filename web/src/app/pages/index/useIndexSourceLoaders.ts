import { useCallback } from "react";
import { toast } from "sonner";

import {
  inferRemoteUrdfFileName,
  resolveRemoteUrdfFileUrl,
} from "@/app/pages/index/indexPageHelpers";
import {
  buildIluGitHubCandidateFileList,
  fetchIluGitHubRepoFiles,
  isRobotFilePath,
} from "@/features/urdf/github/iluGitHubImport";
import { fetchGitHubFilesAsFileObjects } from "@/features/urdf/github/githubRepo";
import {
  findURDFCandidates,
  parseGitHubUrl,
  resolveRepositoryXacroTargetPath,
} from "@/features/urdf/github/githubRepo";
import type {
  LoadUrdfTextOptions,
  UrdfFileInput,
} from "@/features/urdf/loader/urdfLoaderTypes";
import type { SourceEntryGitHubParams } from "@/app/pages/index/sourceEntryTypes";
import { readUnknownErrorMessage } from "@/shared/lib/errorMessages";
import type { GitHubSource } from "@/shared/store/useGitHubSourceStore";
import type { NativeRobotFormat } from "@/features/layout/page/NativeRobotViewer";

type UseIndexSourceLoadersParams = {
  clearCameras: () => void;
  clearGitHubSource: () => void;
  loadFilesFromFolder: (fileList: FileList) => Promise<void>;
  loadUrdfText: (content: string, options?: LoadUrdfTextOptions) => void;
  setGitHubSource: (source: GitHubSource) => void;
  onNativeRobotSelected: (files: File[], primaryPath: string, format: NativeRobotFormat) => Promise<void>;
};

export const useIndexSourceLoaders = ({
  clearCameras,
  clearGitHubSource,
  loadFilesFromFolder,
  loadUrdfText,
  setGitHubSource,
  onNativeRobotSelected,
}: UseIndexSourceLoadersParams) => {
  const loadFilesFromFolderWithFreshCameras = useCallback(
    async (fileList: UrdfFileInput, options?: { preserveCameras?: boolean }) => {
      if (!options?.preserveCameras) {
        clearCameras();
      }
      await loadFilesFromFolder(fileList as FileList);
    },
    [clearCameras, loadFilesFromFolder]
  );

  const handleLoadGitHubSource = useCallback(
    async ({ repoUrl, urdfPath, assetPath, token }: SourceEntryGitHubParams) => {
      try {
        const repoInfo = parseGitHubUrl(repoUrl);
        if (!repoInfo) {
          throw new Error("Enter a valid GitHub repository URL.");
        }

        const pinnedPath = repoInfo.path && isRobotFilePath(repoInfo.path)
          ? repoInfo.path : undefined;
        const sourceInfo = {
          owner: repoInfo.owner,
          repo: repoInfo.repo,
          path: pinnedPath ? undefined : repoInfo.path,
          branch: repoInfo.branch,
        };
        const files = await fetchIluGitHubRepoFiles(sourceInfo, token);
        const requestedPath = assetPath?.trim() || urdfPath?.trim() || pinnedPath;
        const nativePrimary = requestedPath && /\.(mjcf|xml|usd|usda|usdc|usdz)$/i.test(requestedPath)
          ? files.find((file) => file.type === "file" && file.path === requestedPath)
          : undefined;
        if (nativePrimary) {
          const format: NativeRobotFormat = /\.(usd|usda|usdc|usdz)$/i.test(nativePrimary.path) ? "USD" : "MJCF";
          const parent = nativePrimary.path.includes("/")
            ? nativePrimary.path.slice(0, nativePrimary.path.lastIndexOf("/"))
            : "";
          const packageFiles = files.filter((file) => file.type === "file" &&
            (!parent || file.path === parent || file.path.startsWith(`${parent}/`)));
          const fileObjects = await fetchGitHubFilesAsFileObjects(
            files,
            repoInfo.owner,
            repoInfo.repo,
            token,
            packageFiles
          );
          await onNativeRobotSelected(fileObjects, nativePrimary.path, format);
          toast.success(`Loaded ${nativePrimary.path} from GitHub`);
          return;
        }
        const candidatePath = requestedPath
          ? resolveRepositoryXacroTargetPath(files, requestedPath)
          : findURDFCandidates(files)[0]?.path;

        if (!candidatePath) {
          throw new Error("No URDF or Xacro file was found in that repository.");
        }

        const fileList = await buildIluGitHubCandidateFileList(
          {
            files,
            owner: repoInfo.owner,
            repo: repoInfo.repo,
            branch: repoInfo.branch,
            path: repoInfo.path,
            token,
          },
          candidatePath
        );

        setGitHubSource({
          owner: repoInfo.owner,
          repo: repoInfo.repo,
          branch: repoInfo.branch,
          path: repoInfo.path,
          token,
          files,
          urdfPath: candidatePath,
        });
        await loadFilesFromFolderWithFreshCameras(fileList);
        toast.success(`Loaded ${candidatePath} from GitHub`);
      } catch (error) {
        const message = readUnknownErrorMessage(error, "Failed to load GitHub repository.");
        toast.error(message);
        throw error;
      }
    },
    [loadFilesFromFolderWithFreshCameras, onNativeRobotSelected, setGitHubSource]
  );

  const handleLoadUrlSource = useCallback(
    async (url: string) => {
      try {
        const resolvedUrl = resolveRemoteUrdfFileUrl(url);
        const response = await fetch(resolvedUrl);
        if (!response.ok) {
          throw new Error(`Failed to fetch URDF URL (${response.status})`);
        }
        const content = await response.text();
        const file = new File([content], inferRemoteUrdfFileName(resolvedUrl), {
          type: response.headers.get("content-type") || "application/xml",
        });
        clearGitHubSource();
        await loadFilesFromFolderWithFreshCameras([file]);
        toast.success("Loaded URDF from URL");
      } catch (error) {
        const message = readUnknownErrorMessage(error, "Failed to load URDF URL.");
        toast.error(message);
      }
    },
    [clearGitHubSource, loadFilesFromFolderWithFreshCameras]
  );

  const loadDemoUrdfTextWithFreshCameras = useCallback(
    (content: string, options?: LoadUrdfTextOptions) => {
      clearCameras();
      loadUrdfText(content, options);
    },
    [clearCameras, loadUrdfText]
  );

  return {
    handleLoadGitHubSource,
    handleLoadUrlSource,
    loadDemoUrdfTextWithFreshCameras,
    loadFilesFromFolderWithFreshCameras,
  };
};
