import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createJointDrag } from "../../../public/jointMotion.js";
import { useJointStore } from "@/shared/store/useJointStore";
import { DEG_TO_RAD } from "@/shared/lib/angleConversions";
import { clampNumberToOptionalBounds, toFiniteNumberOrNull } from "@/shared/lib/numeric";
import { lockDocumentBodyInteraction } from "@/features/layout/documentBodyInteractionLock";
import {
  isJointResetShortcut,
  resolveJointDragCursor,
  resolveJointDragDelta,
  resolveJointDragDirection,
  type DragDirection,
} from "@/features/layout/jointValueInteractionHelpers";

const JOINT_VALUE_INTERACTION_PARAMS = {
  drag: {
    defaultSensitivityRad: 0.005,
    rangeSensitivityDivisor: 800,
    fineMultiplier: 0.2,
    initialCursor: "ns-resize",
  },
  step: {
    fineDeg: 0.1,
    defaultDeg: 1,
    coarseDeg: 10,
  },
  snap: {
    incrementDeg: 5,
  },
} as const;

interface JointValueDragState {
  startX: number;
  startY: number;
  startValue: number;
  sensitivity: number;
}

interface JointValueInteractionOptions {
  linear?: boolean;
  useViewer?: boolean;
  velocity?: number | null;
  clampLower: number;
  clampUpper: number;
  disabled?: boolean;
  displayMax: number;
  displayMin: number;
  onValueChange: (value: number) => void;
  resolvedValue: number;
}

interface ApplyJointValueOptions {
  snap?: boolean;
}

export const clampJointValue = (value: number, lower: number, upper: number): number => {
  const finiteLower = toFiniteNumberOrNull(lower);
  const finiteUpper = toFiniteNumberOrNull(upper);
  return clampNumberToOptionalBounds(value, {
    min: finiteLower ?? undefined,
    max: finiteUpper ?? undefined,
  });
};

export const snapJointValue = (value: number, shouldSnap: boolean): number => {
  if (!shouldSnap) return value;
  const snapIncrementRad = JOINT_VALUE_INTERACTION_PARAMS.snap.incrementDeg * DEG_TO_RAD;
  return Math.round(value / snapIncrementRad) * snapIncrementRad;
};

export const getJointDragSensitivityRad = (
  displayMin: number,
  displayMax: number,
  isFine: boolean
): number => {
  const displayRange = displayMax - displayMin;
  let sensitivity =
    !Number.isFinite(displayRange) || displayRange === 0
      ? JOINT_VALUE_INTERACTION_PARAMS.drag.defaultSensitivityRad
      : displayRange / JOINT_VALUE_INTERACTION_PARAMS.drag.rangeSensitivityDivisor;

  if (isFine) {
    sensitivity *= JOINT_VALUE_INTERACTION_PARAMS.drag.fineMultiplier;
  }

  return sensitivity;
};

export const getJointStepRad = (isFine: boolean, isCoarse: boolean): number => {
  const stepDeg = isCoarse
    ? JOINT_VALUE_INTERACTION_PARAMS.step.coarseDeg
    : isFine
      ? JOINT_VALUE_INTERACTION_PARAMS.step.fineDeg
      : JOINT_VALUE_INTERACTION_PARAMS.step.defaultDeg;
  return stepDeg * DEG_TO_RAD;
};

export const useJointValueInteraction = ({
  linear = false,
  useViewer = false,
  velocity,
  clampLower,
  clampUpper,
  disabled = false,
  displayMax,
  displayMin,
  onValueChange,
  resolvedValue,
}: JointValueInteractionOptions) => {
  const valueDisplayRef = useRef<HTMLSpanElement>(null);
  const [isValueFocused, setIsValueFocused] = useState(false);
  const motion = useRef<ReturnType<typeof createJointDrag> | null>(null);
  const dragDirection = useRef<DragDirection>("undecided");
  const releaseDocumentBodyInteractionRef = useRef<(() => void) | null>(null);
  const dragState = useRef<JointValueDragState>({
    startX: 0,
    startY: 0,
    startValue: resolvedValue,
    sensitivity: getJointDragSensitivityRad(displayMin, displayMax, false),
  });

  const clampValue = useCallback(
    (value: number) => clampJointValue(value, clampLower, clampUpper),
    [clampLower, clampUpper]
  );

  const latest = useRef({ onValueChange, resolvedValue });
  useLayoutEffect(() => {
    latest.current = { onValueChange, resolvedValue };
  }, [onValueChange, resolvedValue]);

  const step = useCallback((fine: boolean, coarse: boolean) =>
    linear ? (coarse ? 0.1 : fine ? 0.001 : 0.01) : getJointStepRad(fine, coarse), [linear]);

  const applyValueChange = useCallback(
    (value: number, options?: ApplyJointValueOptions) => {
      const snapped = linear ? value : snapJointValue(value, Boolean(options?.snap));
      const clamped = clampValue(snapped);
      if (!Number.isFinite(clamped)) return;
      if (motion.current) {
        motion.current.move(clamped);
        return;
      }
      if (clamped === latest.current.resolvedValue) return;
      latest.current.onValueChange(clamped);
    },
    [clampValue, linear]
  );

  const handleValueMouseMove = useCallback(
    (event: MouseEvent) => {
      if (!motion.current) return;
      event.preventDefault();

      if (event.altKey) {
        applyValueChange(0);
        return;
      }

      const deltaX = event.clientX - dragState.current.startX;
      const deltaY = dragState.current.startY - event.clientY;

      const nextDirection = resolveJointDragDirection({
        deltaX,
        deltaY,
        previousDirection: dragDirection.current,
      });
      if (nextDirection !== dragDirection.current) {
        dragDirection.current = nextDirection;
        if (nextDirection !== "undecided") {
          releaseDocumentBodyInteractionRef.current?.();
          releaseDocumentBodyInteractionRef.current = lockDocumentBodyInteraction({
            cursor: resolveJointDragCursor(nextDirection),
          });
        }
      }

      if (nextDirection === "undecided") return;
      const dragDelta = resolveJointDragDelta({
        deltaX,
        deltaY,
        direction: dragDirection.current,
      });
      const sensitivity = dragState.current.sensitivity * (event.shiftKey ? JOINT_VALUE_INTERACTION_PARAMS.drag.fineMultiplier : 1);
      applyValueChange(dragState.current.startValue + dragDelta * sensitivity, {
        snap: event.ctrlKey,
      });
    },
    [applyValueChange]
  );

  const handleValueMouseUp = useCallback(
    (event?: Event) => {
      if (!motion.current) return;
      if (event?.type === "mouseup") {
        event.preventDefault();
      }
      window.removeEventListener("mousemove", handleValueMouseMove);
      window.removeEventListener("mouseup", handleValueMouseUp);
      window.removeEventListener("blur", handleValueMouseUp);
      if (useViewer) useJointStore.setState({ sliderDragging: false });
      releaseDocumentBodyInteractionRef.current?.();
      releaseDocumentBodyInteractionRef.current = null;
      motion.current.stop();
      motion.current = null;
      dragDirection.current = "undecided";
    },
    [handleValueMouseMove, useViewer]
  );

  useEffect(() => () => handleValueMouseUp(), [handleValueMouseUp]);

  const handleValueMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLSpanElement>) => {
      if (disabled) return;
      if (event.button !== 0 && event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();

      if (event.altKey) {
        applyValueChange(0);
        return;
      }

      valueDisplayRef.current?.focus();

      motion.current = createJointDrag(resolvedValue, velocity, (next: number) => latest.current.onValueChange(next));
      if (useViewer) useJointStore.setState({ sliderDragging: true });
      dragDirection.current = "undecided";
      dragState.current = {
        startX: event.clientX,
        startY: event.clientY,
        startValue: resolvedValue,
        sensitivity: getJointDragSensitivityRad(displayMin, displayMax, false),
      };

      releaseDocumentBodyInteractionRef.current?.();
      releaseDocumentBodyInteractionRef.current = lockDocumentBodyInteraction({
        cursor: JOINT_VALUE_INTERACTION_PARAMS.drag.initialCursor,
      });
      window.addEventListener("mousemove", handleValueMouseMove);
      window.addEventListener("mouseup", handleValueMouseUp);
      window.addEventListener("blur", handleValueMouseUp);
    },
    [applyValueChange, disabled, displayMax, displayMin, handleValueMouseMove, handleValueMouseUp, resolvedValue, useViewer, velocity]
  );

  const handleValueWheel = useCallback(
    (event: ReactWheelEvent<HTMLSpanElement>) => {
      if (disabled || !isValueFocused) return;
      event.preventDefault();
      event.stopPropagation();

      if (event.altKey) {
        applyValueChange(0);
        return;
      }

      const direction = event.deltaY < 0 ? 1 : -1;
      applyValueChange(resolvedValue + step(event.shiftKey, event.ctrlKey) * direction);
    },
    [applyValueChange, disabled, isValueFocused, resolvedValue, step]
  );

  const handleValueKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLSpanElement>) => {
      if (disabled) return;

      if (["ArrowUp", "ArrowRight", "PageUp"].includes(event.key)) {
        event.preventDefault();
        applyValueChange(resolvedValue + step(event.shiftKey, event.ctrlKey), {
          snap: event.ctrlKey,
        });
      } else if (["ArrowDown", "ArrowLeft", "PageDown"].includes(event.key)) {
        event.preventDefault();
        applyValueChange(resolvedValue - step(event.shiftKey, event.ctrlKey), {
          snap: event.ctrlKey,
        });
      } else if (event.key === "Home" && Number.isFinite(clampLower)) {
        event.preventDefault();
        applyValueChange(clampLower, { snap: event.ctrlKey });
      } else if (event.key === "End" && Number.isFinite(clampUpper)) {
        event.preventDefault();
        applyValueChange(clampUpper, { snap: event.ctrlKey });
      } else if (isJointResetShortcut({ altKey: event.altKey, key: event.key })) {
        event.preventDefault();
        applyValueChange(0);
      }
    },
    [applyValueChange, clampLower, clampUpper, disabled, resolvedValue, step]
  );

  return {
    clampValue,
    handleValueKeyDown,
    handleValueMouseDown,
    handleValueWheel,
    setIsValueFocused,
    valueDisplayRef,
  };
};
