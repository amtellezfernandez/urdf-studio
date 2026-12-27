import { NumberInput } from "@/shared/ui/number-input";
import { cn } from "@/shared/lib/utils";

interface Vector3InputsProps {
  values: [number, number, number];
  onChange: (index: number, value: number) => void;
  step?: number;
  min?: number;
  compact?: boolean;
  className?: string;
  inputClassName?: string;
  ariaLabels?: [string, string, string];
}

export const Vector3Inputs = ({
  values,
  onChange,
  step = 0.01,
  min,
  compact = true,
  className,
  inputClassName = "w-16",
  ariaLabels,
}: Vector3InputsProps) => {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {values.map((componentValue, componentIndex) => (
        <NumberInput
          key={componentIndex}
          aria-label={ariaLabels?.[componentIndex]}
          value={componentValue}
          onValueChange={(newComponentValue) => onChange(componentIndex, newComponentValue)}
          step={step}
          min={min}
          compact={compact}
          className={inputClassName}
        />
      ))}
    </div>
  );
};
