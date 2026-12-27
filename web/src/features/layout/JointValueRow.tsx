import { BlenderPropertyRow } from "@/shared/ui/blender-panel";
import { CustomSlider } from "@/shared/ui/custom-slider";
import { NumberInput } from "@/shared/ui/number-input";
import { DEG_TO_RAD, RAD_TO_DEG } from "@/shared/lib/angleConversions";
import type { JointLimitInfo } from "@/shared/lib/urdfBrowser";
import { jointDisplayStep } from "@/features/layout/jointControlParams";
import { clampJointValue } from "@/features/layout/jointValueInteraction";
import type { JointValueRange } from "@/features/layout/jointValueRange";

type JointValueRowProps = {
  jointName: string;
  jointType: JointLimitInfo["type"];
  angleUnit: "rad" | "deg";
  value: number;
  velocity?: number | null;
  range: JointValueRange;
  onValueChange: (value: number) => void;
  onDragEnd?: (before: number, after: number) => void;
  onDragChange?: (active: boolean) => void;
};

export function JointValueRow({
  jointName, jointType: currentType, angleUnit: preferredUnit, value, velocity, range, onValueChange, onDragEnd, onDragChange,
}: JointValueRowProps) {
  const { displayMin: min, displayMax: max, clampLower, clampUpper } = range;
  const linear = currentType === "prismatic";
  const angleUnit = linear ? "rad" : preferredUnit;
  const unit = linear ? "m" : angleUnit;
  const isFixedJoint = currentType === "fixed";
  const displayStep = jointDisplayStep(linear, angleUnit);
  const clampValue = (next: number) => clampJointValue(next, clampLower ?? -Infinity, clampUpper ?? Infinity);
  return (
    <BlenderPropertyRow label={linear ? "Pos" : "Angle"} labelWidth="w-12">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1">
        <div className="min-w-0 flex-[1_1_56px]">
          <CustomSlider
            key={jointName}
            label={`Move ${jointName}`}
            velocity={velocity}
            onDragChange={onDragChange}
            onDragEnd={onDragEnd}
            value={[value]}
            onValueChange={(nextSliderValue) => {
              if (isFixedJoint) return;
              onValueChange(clampValue(nextSliderValue[0]));
            }}
            min={min}
            max={max}
            step={angleUnit === "deg" ? displayStep * DEG_TO_RAD : displayStep}
            disabled={isFixedJoint}
            jointType={currentType}
          />
        </div>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-[9px] text-muted-foreground">{unit}</span>
          <NumberInput
            key={`${jointName}:${unit}`}
            value={angleUnit === "deg" ? value * RAD_TO_DEG : value}
            onValueChange={(nextDisplayValue) => {
              if (isFixedJoint) return;
              const radValue = angleUnit === "deg" ? nextDisplayValue * DEG_TO_RAD : nextDisplayValue;
              const clampedValue = clampValue(radValue);
              onValueChange(clampedValue);
            }}
            step={displayStep}
            precision={linear ? 4 : 3}
            aria-label={`${jointName} ${linear ? "position" : "angle"} (${unit})`}
            inputMode="decimal"
            min={
              Number.isFinite(clampLower)
                ? angleUnit === "deg"
                  ? (clampLower as number) * RAD_TO_DEG
                  : (clampLower as number)
                : undefined
            }
            max={
              Number.isFinite(clampUpper)
                ? angleUnit === "deg"
                  ? (clampUpper as number) * RAD_TO_DEG
                  : (clampUpper as number)
                : undefined
            }
            compact
            className="w-16"
            disabled={isFixedJoint}
          />
        </div>
      </div>
    </BlenderPropertyRow>
  );
}
