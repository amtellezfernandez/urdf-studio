import {
  checkCandidatesForUnsupportedFormats,
  convertGitHubFilesToFileList,
  fetchRepoContents,
  findURDFCandidates,
  parseGitHubUrl,
  type GitHubFile,
  type URDFCandidate,
} from "@/features/urdf/github/githubRepo";

export type IluGitHubRepoSource = {
  owner: string;
  repo: string;
  path?: string;
  branch?: string;
};

export const fetchIluGitHubRepoFiles = async (
  sourceInfo: IluGitHubRepoSource,
  token?: string
): Promise<GitHubFile[]> =>
  fetchRepoContents(
    sourceInfo.owner,
    sourceInfo.repo,
    sourceInfo.path,
    token,
    {
      branch: sourceInfo.branch,
      strategy: (!token && !sourceInfo.path ? "archive-first" : "auto") as
        | "archive-first"
        | "auto",
    }
);

export const buildIluGitHubCandidateFileList = (
  source: IluGitHubRepoSource & { files: GitHubFile[]; token?: string },
  candidatePath: string,
  options?: { additionalUrdfPaths?: string[]; onProgress?: (completed: number, total: number) => void }
): Promise<FileList> =>
  convertGitHubFilesToFileList(
    source.files,
    candidatePath,
    source.owner,
    source.repo,
    source.token,
    {
      ...options,
      branch: source.branch,
    }
  );

export const isRobotFilePath = (path: string) => /\.(urdf|xacro|mjcf|xml|usd|usda|usdc|usdz)$/i.test(path);

export type RobotChoice = {
  path: string;
  inspect?: () => Promise<URDFCandidate>;
};

export async function discoverGitHubRobots(repoUrl: string): Promise<RobotChoice[]> {
  const source = parseGitHubUrl(repoUrl);
  if (!source) throw new Error("Enter a valid GitHub repository link.");
  if (source.path && isRobotFilePath(source.path)) return [{ path: source.path }];
  const files = await fetchIluGitHubRepoFiles(source);
  const robots: RobotChoice[] = findURDFCandidates(files)
    .filter(candidate => !candidate.isXacro || !/^(const|leg|stairs|depthCamera|ultraSound)\.xacro$/i.test(candidate.name))
    .map(candidate => ({
      path: candidate.path,
      inspect: candidate.isXacro ? undefined : async () => {
        const [result] = await checkCandidatesForUnsupportedFormats(
          [candidate], files, source.owner, source.repo
        );
        return result;
      },
    }));
  for (const file of files) {
    if (file.type !== "file") continue;
    if (/\.(mjcf|usd|usda|usdc|usdz)$/i.test(file.path) ||
        (/\.xml$/i.test(file.path) && !/^(package|manifest|model|.*plugins?)\.xml$/i.test(file.name))) {
      robots.push({ path: file.path });
    }
  }
  if (!robots.length) throw new Error("No robot files found in this repository.");
  return robots;
}
