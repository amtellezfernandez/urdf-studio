import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import type { URDFRobot } from "urdf-loader";

import jointColors from "@/shared/joint_colors.json";
import type { JointLimits } from "@/shared/lib/urdfBrowser";
import { useLinkHighlightStore } from "@/shared/store/useLinkHighlightStore";
import { createLinkObjectResolver } from "@/features/viewer/linkObjectResolver";
import { setEmissiveColor } from "@/features/viewer/viewer-helpers";
import { hexToThreeJsHex } from "@/features/viewer/viewer3dHelpers";

type HighlightOptions = {
  jointName?: string | null;
  colorOverride?: number;
};

type UseViewerLinkHighlightsParams = {
  robotRef: { current: URDFRobot | null };
  jointLimits?: JointLimits;
  selectedJoint?: string | null;
  selectedLink?: string | null;
};

const resolveJointHighlightColor = (
  jointName: string | null,
  jointLimits: JointLimits | undefined,
  colorOverride: number | undefined
): number => {
  if (colorOverride !== undefined) {
    return colorOverride;
  }
  if (jointName && jointLimits) {
    const jointInfo = jointLimits[jointName];
    if (jointInfo?.type) {
      const jointType = jointInfo.type as keyof typeof jointColors;
      if (jointColors[jointType]) {
        return hexToThreeJsHex(jointColors[jointType]);
      }
    }
  }
  return hexToThreeJsHex(jointColors.light_gray);
};

const tintMaterial = (material: THREE.Material, color: number) => {
  const copy = material.clone();
  if ("emissive" in copy) {
    setEmissiveColor(copy, color);
    if ("emissiveIntensity" in copy) copy.emissiveIntensity = 1;
  } else if ("color" in copy && copy.color instanceof THREE.Color) {
    copy.color.setHex(color);
  }
  return copy;
};

export const useViewerLinkHighlights = ({
  robotRef,
  jointLimits,
  selectedJoint,
  selectedLink,
}: UseViewerLinkHighlightsParams) => {
  const highlightedMeshesRef = useRef(new Map<THREE.Mesh, {
    original: THREE.Material | THREE.Material[];
    tinted: THREE.Material | THREE.Material[];
  }>());
  const highlightedLinks = useLinkHighlightStore((state) => state.highlightedLinks);

  const clearHighlights = useCallback(() => {
    for (const [mesh, { original, tinted }] of highlightedMeshesRef.current) {
      if (mesh.material === tinted) mesh.material = original;
      for (const material of Array.isArray(tinted) ? tinted : [tinted]) material.dispose();
    }
    highlightedMeshesRef.current.clear();
  }, []);

  const applyHighlightToLink = useCallback(
    (linkName: string, options?: HighlightOptions) => {
      const robot = robotRef.current;
      if (!robot) return;
      const resolveLinkObject = createLinkObjectResolver(robot);
      const link = resolveLinkObject(linkName);
      if (!link) return;

      const highlightColor = resolveJointHighlightColor(
        options?.jointName ?? null,
        jointLimits,
        options?.colorOverride
      );
      const joints = new Set<THREE.Object3D>(Object.values(robot.joints || {}));

      const traverseLinkOnly = (object: THREE.Object3D) => {
        // Fixed attachments move with this link. Stop at the next movable joint.
        if (joints.has(object) && (object as THREE.Object3D & { jointType?: string }).jointType !== "fixed") return;
        if (object instanceof THREE.Mesh && !highlightedMeshesRef.current.has(object)) {
          const original = object.material;
          const tinted = Array.isArray(original)
            ? original.map(material => tintMaterial(material, highlightColor))
            : tintMaterial(original, highlightColor);
          highlightedMeshesRef.current.set(object, { original, tinted });
          object.material = tinted;
        }
        object.children.forEach(traverseLinkOnly);
      };

      traverseLinkOnly(link);
    },
    [jointLimits, robotRef]
  );

  const highlightLink = useCallback(
    (linkName: string, jointName?: string | null) => {
      clearHighlights();
      applyHighlightToLink(linkName, { jointName });
    },
    [applyHighlightToLink, clearHighlights]
  );

  const highlightLinks = useCallback(
    (linkNames: string[]) => {
      clearHighlights();
      const batchHighlightColor = hexToThreeJsHex(jointColors.light_gray);
      linkNames.forEach((linkName) => {
        applyHighlightToLink(linkName, {
          colorOverride: batchHighlightColor,
        });
      });
    },
    [applyHighlightToLink, clearHighlights]
  );

  const getLinkNameForJoint = useCallback(
    (jointName: string): string | null => {
      const robot = robotRef.current;
      if (!robot) return null;
      const joint = robot.joints?.[jointName];
      if (!joint) return null;
      const linkNames = new Set(Object.keys(robot.links || {}));
      for (const child of joint.children ?? []) {
        if (linkNames.has(child.name)) return child.name;
      }
      return null;
    },
    [robotRef]
  );

  const refreshHighlights = useCallback(() => {
    const robot = robotRef.current;
    if (!robot) {
      clearHighlights();
      return;
    }
    if (highlightedLinks.length > 0) {
      highlightLinks(highlightedLinks);
    } else if (selectedJoint) {
      const linkName = getLinkNameForJoint(selectedJoint);
      if (linkName) highlightLink(linkName, selectedJoint);
      else clearHighlights();
    } else if (selectedLink) {
      highlightLink(selectedLink);
    } else {
      clearHighlights();
    }
  }, [
    clearHighlights,
    getLinkNameForJoint,
    highlightedLinks,
    highlightLink,
    highlightLinks,
    robotRef,
    selectedJoint,
    selectedLink,
  ]);

  useEffect(() => {
    refreshHighlights();
    return clearHighlights;
  }, [clearHighlights, refreshHighlights]);

  return {
    refreshHighlights,
    highlightLink,
  };
};
