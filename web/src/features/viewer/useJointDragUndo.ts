import { useCallback, useEffect, useRef } from "react";
import { isEditableKeyboardTarget } from "@/features/viewer/viewer3dHelpers";
import { jointHistoryCommand } from "../../../public/studioViewport.js";

type JointState = { jointValues: Record<string, number> };
type JointDrag = { joint: string; before: number; after: number };

type RecordDrag = (joint: string, before: number, after: number) => void;

// The sidebar and viewer are siblings. Route completed gestures to the active
// viewer for this store without sharing history between robot sessions.
const recorders = new WeakMap<object, RecordDrag>();

export function recordSidebarDrag(store: object, joint: string, before: number, after: number) {
  recorders.get(store)?.(joint, before, after);
}

export function useJointDragUndo(
  source: object | null,
  store: { subscribe: (listener: (state: JointState, previous: JointState) => void) => () => void },
  restore: (joint: string, target: number, expected: number) => boolean,
) {
  const history = useRef<JointDrag[]>([]);
  const cursor = useRef(0);
  const applying = useRef(false);
  useEffect(() => {
    history.current = [];
    cursor.current = 0;
    if (!source) return;
    return store.subscribe((state, previous) => {
      if (!applying.current && state.jointValues !== previous.jointValues) {
        history.current.length = cursor.current;
      }
    });
  }, [source, store]);

  const record = useCallback((joint: string, before: number, after: number) => {
    if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
    history.current.length = cursor.current;
    history.current.push({ joint, before, after });
    if (history.current.length > 50) history.current.shift();
    cursor.current = history.current.length;
  }, []);

  useEffect(() => {
    if (!source) return;
    recorders.set(store, record);
    return () => {
      if (recorders.get(store) === record) recorders.delete(store);
    };
  }, [source, store, record]);

  const apply = useCallback((redo: boolean) => {
    const drag = history.current[redo ? cursor.current : cursor.current - 1];
    if (!source || !drag) return false;
    const { joint, before, after } = drag;
    applying.current = true;
    try {
      if (!restore(joint, redo ? after : before, redo ? before : after)) return false;
    } finally {
      applying.current = false;
    }
    cursor.current += redo ? 1 : -1;
    return true;
  }, [source, restore]);

  useEffect(() => {
    if (!source) return;
    const onKey = (event: KeyboardEvent) => {
      const command = jointHistoryCommand(event);
      if (command && !isEditableKeyboardTarget(event.target) && apply(command === "redo")) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [source, apply]);
  return { record, apply };
}
