import { useCallback, useEffect, useRef } from "react";
import { isEditableKeyboardTarget } from "@/features/viewer/viewer3dHelpers";

type JointDrag = { joint: string; before: number; after: number };

export function useJointDragUndo(
  source: object | null,
  restore: (joint: string, before: number, after: number) => boolean,
) {
  const history = useRef<JointDrag[]>([]);
  useEffect(() => {
    history.current = [];
  }, [source]);

  const record = useCallback((joint: string, before: number, after: number) => {
    if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
    history.current.push({ joint, before, after });
    if (history.current.length > 50) history.current.shift();
  }, []);

  const undo = useCallback(() => {
    const last = history.current.at(-1);
    if (!source || !last || !restore(last.joint, last.before, last.after)) return false;
    history.current.pop();
    return true;
  }, [source, restore]);

  useEffect(() => {
    if (!source) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.shiftKey || event.altKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z" ||
          isEditableKeyboardTarget(event.target)) return;
      if (undo()) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [source, undo]);
  return { record, undo };
}
