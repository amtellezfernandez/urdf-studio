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
import { fetchGitHubFilesAsFileObjects, type GitHubFile } from "@/features/urdf/github/githubRepo";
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
import type { GitHubSource } from "@/shared/store/useGitHubSourceStore";
import type { NativeRobotFormat } from "@/features/layout/page/NativeRobotViewer";

export async function fetchMjcfPackage(files: GitHubFile[], primary: GitHubFile, owner: string, repo: string, token?: string, onProgress?: SourceEntryGitHubParams["onProgress"]) {
  const index = new Map(files.map(file => [file.path.toLowerCase(), file]));
  const assets = new Set<GitHubFile>();
  const xmlFiles: File[] = [];
  const resolverUrl = new URL(import.meta.env.BASE_URL + "mujoco/resolveMjcfDependencies.js", location.href).href;
  const { resolveMjcfDependencies } = await import(/* @vite-ignore */ resolverUrl);
  const download = (targets: GitHubFile[], report?: SourceEntryGitHubParams["onProgress"]) => fetchGitHubFilesAsFileObjects(
    files, owner, repo, token, targets, { requiredPaths: targets.map(file => file.path), onProgress: report }
  );
  await resolveMjcfDependencies(primary.path, async (path: string) => {
    const xml = index.get(path.toLowerCase());
    if (!xml || xml.type !== "file") return null;
    const [file] = await download([xml]);
    xmlFiles.push(file);
    return file.text();
  }, (path: string) => {
    const asset = index.get(path.toLowerCase());
    if (!asset || asset.type !== "file") return false;
    assets.add(asset);
    return true;
  });
  return [...xmlFiles, ...await download([...assets], onProgress)];
}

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
    async ({ repoUrl, urdfPath, assetPath, token, onProgress }: SourceEntryGitHubParams) => {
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
        const fileObjects = format === "MJCF"
          ? await fetchMjcfPackage(files, nativePrimary, repoInfo.owner, repoInfo.repo, token, onProgress)
          : await fetchGitHubFilesAsFileObjects(
          files,
          repoInfo.owner,
          repoInfo.repo,
          token,
          packageFiles,
          { onProgress }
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
          candidatePath,
          { onProgress }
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
    },
    [loadFilesFromFolderWithFreshCameras, onNativeRobotSelected, setGitHubSource]
  );

  const handleLoadUrlSource = useCallback(
    async (url: string) => {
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
