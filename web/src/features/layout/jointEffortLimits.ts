import type { JointLimits } from "@/shared/lib/urdfBrowser";

export const selectJointEffortLimits = (
  jointLimits?: JointLimits
): Record<string, number | null> => Object.fromEntries(
  Object.entries(jointLimits ?? {}).map(([jointName, limits]) => [
    jointName,
    limits.effort ?? null,
  ])
);
