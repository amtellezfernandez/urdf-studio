import type { UrdfFileInput } from "@/features/urdf/loader/urdfLoaderTypes";
import type { NativeRobotFormat } from "@/features/layout/page/NativeRobotViewer";

export type SourceEntryGitHubParams = {
  repoUrl: string;
  urdfPath?: string;
  assetPath?: string;
  token?: string;
  onProgress?: (completed: number, total: number) => void;
};

export type SourceEntryWorldLayoutImportOptions = {
  meshUriAssetMap?: Record<string, string>;
};

export type SourceEntryActions = {
  localDraftRecovery?: SourceEntryActions["nativeDraftRecovery"];
  nativeDraftRecovery?: {
    label: string;
    format: NativeRobotFormat | "URDF";
    savedAt: string;
    onRecover: () => void;
    onDiscard: () => void;
  };
  onFolderSelected: (
    fileList: UrdfFileInput,
    options?: { preserveCameras?: boolean }
  ) => Promise<void>;
  onGitHubSelected: (params: SourceEntryGitHubParams) => Promise<void>;
  onUrlSelected: (url: string) => Promise<void>;
  onOpenUsdSelected: (url: string) => Promise<void>;
  onNativeRobotSelected?: (files: File[], primaryPath: string, format: NativeRobotFormat) => Promise<void>;
  onPlayDemoMotion: () => void | Promise<void>;
  onImportWorldLayout: (
    worldLayoutUrl: string,
    options?: SourceEntryWorldLayoutImportOptions
  ) => Promise<void>;
  onOpenWorldOnlyWorkspace: () => void;
};
