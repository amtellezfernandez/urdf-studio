import { describe, expect, it } from "vitest";

import {
  VIEWER_SCENE_FLOOR_PARAMS,
  VIEWER_SCENE_GRID_PARAMS,
} from "@/features/viewer/viewerSceneChromeParams";

describe("ViewerSceneChrome", () => {
  it("uses quarter-meter grid spacing at both quality levels", () => {
    expect(VIEWER_SCENE_GRID_PARAMS.spacingMeters).toBe(0.25);
  });

  it("renders the grid and floor on the same world z plane in every camera view", () => {
    expect(VIEWER_SCENE_GRID_PARAMS.planeZMeters).toBe(
      VIEWER_SCENE_FLOOR_PARAMS.position[2],
    );
  });
});
