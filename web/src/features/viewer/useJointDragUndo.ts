import { useCallback, useEffect, useRef } from "react";
import { isEditableKeyboardTarget } from "@/features/viewer/viewer3dHelpers";

type JointDrag = { joint: string; before: number; after: number };

export function useJointDragUndo(
  source: object | null,
  restore: (joint: string, target: number, expected: number) => boolean,
) {
  const history = useRef<JointDrag[]>([]);
  const cursor = useRef(0);
  useEffect(() => {
    history.current = [];
    cursor.current = 0;
  }, [source]);

  const record = useCallback((joint: string, before: number, after: number) => {
    if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
    history.current.length = cursor.current;
    history.current.push({ joint, before, after });
    if (history.current.length > 50) history.current.shift();
    cursor.current = history.current.length;
  }, []);

  const apply = useCallback((redo: boolean) => {
    const drag = history.current[redo ? cursor.current : cursor.current - 1];
    if (!source || !drag) return false;
    const { joint, before, after } = drag;
    if (!restore(joint, redo ? after : before, redo ? before : after)) return false;
    cursor.current += redo ? 1 : -1;
    return true;
  }, [source, restore]);

  useEffect(() => {
    if (!source) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey ||
          !(event.ctrlKey || event.metaKey) ||
          isEditableKeyboardTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      if (apply(key === "y" || event.shiftKey)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [source, apply]);
  return { record, apply };
}
