import {
  convertGitHubFilesToFileList,
  fetchRepoContents,
  findURDFCandidates,
  parseGitHubUrl,
  type GitHubFile,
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
  options?: { additionalUrdfPaths?: string[] }
): Promise<FileList> =>
  convertGitHubFilesToFileList(
    source.files,
    candidatePath,
    source.owner,
    source.repo,
    source.token,
    {
      additionalUrdfPaths: options?.additionalUrdfPaths,
      branch: source.branch,
    }
  );

export const isRobotFilePath = (path: string) => /\.(urdf|xacro|mjcf|xml|usd|usda|usdc|usdz)$/i.test(path);

export async function discoverGitHubRobots(repoUrl: string): Promise<string[]> {
  const source = parseGitHubUrl(repoUrl);
  if (!source) throw new Error("Enter a valid GitHub repository link.");
  if (source.path && isRobotFilePath(source.path)) return [source.path];
  const files = await fetchIluGitHubRepoFiles(source);
  const robots = findURDFCandidates(files)
    .filter(candidate => !candidate.isXacro || !/^(const|leg|stairs|depthCamera|ultraSound)\.xacro$/i.test(candidate.name))
    .map(candidate => candidate.path);
  for (const file of files) {
    if (file.type !== "file") continue;
    if (/\.(mjcf|usd|usda|usdc|usdz)$/i.test(file.path) ||
        (/\.xml$/i.test(file.path) && !/^(package|manifest|model|.*plugins?)\.xml$/i.test(file.name))) {
      robots.push(file.path);
    }
  }
  if (!robots.length) throw new Error("No robot files found in this repository.");
  return robots;
}
