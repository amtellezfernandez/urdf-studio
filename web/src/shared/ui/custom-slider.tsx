import * as React from "react";
import { hexToRgba } from "@/shared/lib/color";
import { clampNumber } from "@/shared/lib/numeric";
import { cn } from "@/shared/lib/utils";
import jointColors from "@/shared/joint_colors.json";

interface CustomSliderProps {
  label: string;
  onDragChange?: (active: boolean) => void;
  value: number[];
  onValueChange: (value: number[]) => void;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  jointType?: string; // Joint type for color mapping
}

export const CustomSlider = React.forwardRef<HTMLDivElement, CustomSliderProps>(
  ({ label, onDragChange, value, onValueChange, min, max, step = 0.01, disabled = false, className, jointType }, ref) => {
    const active = React.useRef(false);
    const [drag, setDrag] = React.useState<{ min: number; max: number; value: number } | null>(null);
    const pending = React.useRef<number | null>(null);
    const frame = React.useRef<number | null>(null);
    const change = React.useRef(onValueChange);
    React.useLayoutEffect(() => { change.current = onValueChange; }, [onValueChange]);
    const lower = drag?.min ?? min;
    const upper = drag?.max ?? max;
    const current = drag?.value ?? value[0];
    const clampedPercentage = upper > lower
      ? clampNumber((current - lower) / (upper - lower) * 100, 0, 100)
      : 0;

    // Get color for joint type (memoized)
    const jointColor = React.useMemo(() => {
      if (jointType) {
        return (jointColors as Record<string, string>)[jointType] || jointColors.light_gray;
      }
      return jointColors.light_gray;
    }, [jointType]);

    const flush = () => {
      frame.current = null;
      if (pending.current !== null) {
        change.current([pending.current]);
        pending.current = null;
      }
    };

    React.useLayoutEffect(() => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (active.current) onDragChange?.(false);
    }, [onDragChange]);

    const move = (event: React.PointerEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (!rect.width || upper <= lower) return;
      const ratio = clampNumber((event.clientX - rect.left) / rect.width, 0, 1);
      const next = ratio === 0 ? lower : ratio === 1 ? upper :
        clampNumber(Math.round((lower + ratio * (upper - lower)) / step) * step, lower, upper);
      setDrag({ min: lower, max: upper, value: next });
      pending.current = next;
      if (frame.current === null) frame.current = requestAnimationFrame(flush);
    };

    const finish = () => {
      if (!active.current) return;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      flush();
      active.current = false;
      onDragChange?.(false);
      setDrag(null);
    };

    return (
      <div
        ref={ref}
        className={cn(
          "relative w-full h-8 flex items-center cursor-pointer group select-none touch-none",
          disabled && "opacity-50 cursor-not-allowed",
          className
        )}
        role="slider"
        aria-label={label}
        aria-valuemin={lower}
        aria-valuemax={upper}
        aria-valuenow={current}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={event => {
          if (disabled) return;
          const values: Record<string, number> = {
            ArrowLeft: current - step, ArrowDown: current - step,
            ArrowRight: current + step, ArrowUp: current + step,
            Home: lower, End: upper,
          };
          if (values[event.key] === undefined) return;
          event.preventDefault();
          onValueChange([clampNumber(values[event.key], lower, upper)]);
        }}
        onPointerDown={event => {
          if (disabled || event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          active.current = true;
          onDragChange?.(true);
          move(event);
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
        }}
        onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
        }}
        onLostPointerCapture={finish}
      >
        {/* Track background - joint color with opacity */}
        <div 
          className="absolute w-full h-1.5 rounded-full"
          style={{ backgroundColor: hexToRgba(jointColor, 0.15) }}
        />
        
        {/* Active track - joint color, no transition when dragging for instant response */}
        <div
          className="absolute h-1.5 rounded-full"
          style={{ 
            width: `${clampedPercentage}%`,
            backgroundColor: jointColor,
            willChange: drag ? 'width' : 'auto'
          }}
        />
        
        {/* Thumb - joint color */}
        <div
          className={cn(
            "absolute w-3 h-3 rounded-full border-2 shadow-sm",
            drag && "scale-110",
            "group-hover:scale-105"
          )}
          style={{
            left: `calc(${clampedPercentage}% - 6px)`,
            backgroundColor: jointColor,
            borderColor: jointColor,
            willChange: drag ? 'left, transform' : 'auto',
            transform: drag ? 'translateZ(0)' : undefined // Force GPU acceleration
          }}
        />
      </div>
    );
  }
);
CustomSlider.displayName = "CustomSlider";
