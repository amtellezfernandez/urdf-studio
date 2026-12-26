import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import type { GPUMode } from "@/shared/hooks/use-gpu-mode";
import { createStudioBackground, disposeStudioBackground } from "../../../public/studioViewport.js";
import { CUSTOM_AXES_DEFAULT_SIZE, CUSTOM_AXES_NEGATIVE_MARKER_SIZE } from "./customAxesParams";
import { buildNegativeAxisMarkerDistances } from "./customAxesMath";
import { STUDIO_ORBIT_SETTINGS, VIEWER_SCENE_FLOOR_PARAMS, VIEWER_SCENE_GRID_PARAMS } from "./viewerSceneChromeParams";

export function studioViewportSettings(gpuMode: GPUMode, showAxes = true) {
  return {
    background: "#141414",
    gpuMode,
    grid: VIEWER_SCENE_GRID_PARAMS,
    floor: VIEWER_SCENE_FLOOR_PARAMS,
    orbit: STUDIO_ORBIT_SETTINGS,
    axes: showAxes ? [
      { color: 0xbe2c41, direction: [1, 0, 0] },
      { color: 0x6da424, direction: [0, 1, 0] },
      { color: 0x3464ad, direction: [0, 0, 1] },
    ] : [],
    axisLength: CUSTOM_AXES_DEFAULT_SIZE,
    dotSize: CUSTOM_AXES_NEGATIVE_MARKER_SIZE,
    dots: buildNegativeAxisMarkerDistances(CUSTOM_AXES_DEFAULT_SIZE),
  };
}

export function ViewerSceneChrome({ gpuMode, showAxes = true }: { gpuMode: GPUMode; showAxes?: boolean }) {
  const scene = useThree(state => state.scene);
  const background = useMemo(
    () => createStudioBackground(scene, studioViewportSettings(gpuMode, showAxes)),
    [scene, gpuMode, showAxes]
  );
  useEffect(() => () => disposeStudioBackground(background), [background]);
  return <primitive object={background} />;
}
