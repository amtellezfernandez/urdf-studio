import * as React from "react";
import { cn } from "@/shared/lib/utils";
import { ChevronUp, ChevronDown } from "lucide-react";
import { clampNumberToOptionalBounds } from "@/shared/lib/numeric";

interface NumberInputProps extends Omit<React.ComponentProps<"input">, "type" | "onChange"> {
  value?: number;
  onValueChange: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  compact?: boolean;
  allowEmpty?: boolean;
  precision?: number;
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ 
    value, 
    onValueChange, 
    step = 1, 
    min, 
    max, 
    className, 
    compact = false,
    allowEmpty = false,
    precision,
    disabled,
    onBlur: onBlurProp,
    onKeyDown: onKeyDownProp,
    ...props 
  }, ref) => {
    const formatted = value === undefined || !Number.isFinite(value)
      ? allowEmpty ? "" : "0"
      : precision === undefined ? String(value) : String(Number(value.toFixed(precision)));
    const [localValue, setLocalValue] = React.useState(formatted);
    const inputRef = React.useRef<HTMLInputElement>(null);

    React.useEffect(() => {
      setLocalValue(formatted);
    }, [formatted, value]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      setLocalValue(e.target.value);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      if (allowEmpty && localValue.trim() === "") {
        setLocalValue("");
        onBlurProp?.(e);
        return;
      }
      const text = localValue.trim().replace(",", ".");
      const numValue = Number(text);
      if (text !== "" && Number.isFinite(numValue) && localValue !== formatted) {
        const clampedValue = clampNumberToOptionalBounds(numValue, { min, max });
        onValueChange(clampedValue);
        setLocalValue(precision === undefined ? String(clampedValue) : String(Number(clampedValue.toFixed(precision))));
      } else {
        setLocalValue(formatted);
      }
      onBlurProp?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape") {
        setLocalValue(formatted);
        e.stopPropagation();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        const draft = Number(localValue.trim().replace(",", "."));
        const base = localValue !== formatted && localValue.trim() && Number.isFinite(draft) ? draft : value ?? 0;
        const delta = (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 0.1 : 1);
        const next = clampNumberToOptionalBounds(Number((base + delta).toPrecision(12)), { min, max });
        setLocalValue(String(next));
        onValueChange(next);
      } else if (e.key === "Enter") {
        e.currentTarget.blur();
      }
      onKeyDownProp?.(e);
    };

    const increment = () => {
      if (disabled) return;
      const baseValue =
        value === undefined || Number.isNaN(value) ? 0 : value;
      const clampedValue = clampNumberToOptionalBounds(baseValue + step, { min, max });
      onValueChange(clampedValue);
    };

    const decrement = () => {
      if (disabled) return;
      const baseValue =
        value === undefined || Number.isNaN(value) ? 0 : value;
      const clampedValue = clampNumberToOptionalBounds(baseValue - step, { min, max });
      onValueChange(clampedValue);
    };

    if (compact) {
      return (
        <div className={cn("relative flex items-center group", className)}>
          <input
            ref={ref || inputRef}
            type="text"
            value={localValue}
            onChange={handleChange}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            className={cn(
              "w-full h-6 pr-3.5 pl-1 text-[11px] blender-number bg-input border border-border rounded text-foreground",
              "focus:outline-none focus:ring-1 focus:ring-ring",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "group-hover:border-border/80"
            )}
            {...props}
          />
          <div className="absolute right-0 top-0 bottom-0 flex w-2.5 flex-col border-l border-border rounded-r">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                increment();
              }}
              disabled={disabled || (max !== undefined && value >= max)}
              className="h-3 w-2.5 flex items-center justify-center hover:bg-muted/50 disabled:opacity-30 disabled:cursor-not-allowed rounded-tr"
              tabIndex={-1}
            >
              <ChevronUp className="w-2 h-2" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                decrement();
              }}
              disabled={disabled || (min !== undefined && value <= min)}
              className="h-3 w-2.5 flex items-center justify-center hover:bg-muted/50 disabled:opacity-30 disabled:cursor-not-allowed rounded-br border-t border-border"
              tabIndex={-1}
            >
              <ChevronDown className="w-2 h-2" />
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={cn("relative flex items-center gap-1", className)}>
        <input
          ref={ref || inputRef}
          type="text"
          value={localValue}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          className={cn(
            "flex-1 h-7 px-2 text-xs blender-number bg-input border border-border rounded text-foreground",
            "focus:outline-none focus:ring-1 focus:ring-ring",
            "disabled:cursor-not-allowed disabled:opacity-50"
          )}
          {...props}
        />
        <div className="flex flex-col">
          <button
            type="button"
            onClick={increment}
            disabled={disabled || (max !== undefined && value >= max)}
            className="h-3.5 w-4 flex items-center justify-center hover:bg-muted/50 disabled:opacity-30 disabled:cursor-not-allowed border border-border rounded-t"
          >
            <ChevronUp className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={decrement}
            disabled={disabled || (min !== undefined && value <= min)}
            className="h-3.5 w-4 flex items-center justify-center hover:bg-muted/50 disabled:opacity-30 disabled:cursor-not-allowed border border-border border-t-0 rounded-b"
          >
            <ChevronDown className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }
);

NumberInput.displayName = "NumberInput";
