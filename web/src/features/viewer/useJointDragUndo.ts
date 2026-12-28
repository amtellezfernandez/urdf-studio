import { useCallback, useEffect, useRef } from "react";
import { isEditableKeyboardTarget } from "@/features/viewer/viewer3dHelpers";
import type { JointDragHistory } from "@/shared/lib/urdfBrowser";
import { jointHistoryCommand } from "../../../public/studioViewport.js";

type JointState = { jointValues: Record<string, number> };
type JointDrag = JointDragHistory["entries"][number];
export type { JointDragHistory } from "@/shared/lib/urdfBrowser";
const MAX_DRAGS = 50;

function restoreHistory(saved?: JointDragHistory): JointDragHistory {
  if (!saved || !Array.isArray(saved.entries) || saved.entries.length > MAX_DRAGS ||
      !Number.isInteger(saved.cursor) || saved.cursor < 0 || saved.cursor > saved.entries.length ||
      !saved.entries.every(drag => drag && typeof drag.joint === "string" &&
        Number.isFinite(drag.before) && Number.isFinite(drag.after))) {
    return { entries: [], cursor: 0 };
  }
  return { entries: [...saved.entries], cursor: saved.cursor };
}

type RecordDrag = (joint: string, before: number, after: number) => void;
type CompletedDragListener = (joint: string, before: number, after: number) => void;

// The sidebar and viewer are siblings. Route completed gestures to the active
// viewer for this store without sharing history between robot sessions.
const recorders = new WeakMap<object, RecordDrag>();
const completedListeners = new WeakMap<object, Set<CompletedDragListener>>();

export function subscribeCompletedJointDrag(store: object, listener: CompletedDragListener) {
  let listeners = completedListeners.get(store);
  if (!listeners) completedListeners.set(store, listeners = new Set());
  listeners.add(listener);
  return () => {
    listeners!.delete(listener);
    if (!listeners!.size) completedListeners.delete(store);
  };
}

function notifyCompletedDrag(store: object, joint: string, before: number, after: number) {
  completedListeners.get(store)?.forEach(listener => listener(joint, before, after));
}

export function recordSidebarDrag(store: object, joint: string, before: number, after: number) {
  recorders.get(store)?.(joint, before, after);
}

export function useJointDragUndo(
  source: object | null,
  store: { subscribe: (listener: (state: JointState, previous: JointState) => void) => () => void },
  restore: (joint: string, target: number, expected: number) => boolean | "stale",
  saved?: JointDragHistory,
  persist?: (history: JointDragHistory) => void,
) {
  const history = useRef<JointDrag[]>([]);
  const cursor = useRef(0);
  const applying = useRef(false);
  const publish = useCallback(() => {
    persist?.({ entries: [...history.current], cursor: cursor.current });
  }, [persist]);
  const restoreSavedHistory = useCallback(() => {
    const restored = restoreHistory(saved);
    history.current = restored.entries;
    cursor.current = restored.cursor;
    publish();
  }, [saved, publish]);

  useEffect(() => {
    history.current = [];
    cursor.current = 0;
    if (!source) return;
    return store.subscribe((state, previous) => {
      if (!applying.current && state.jointValues !== previous.jointValues && cursor.current < history.current.length) {
        history.current.length = cursor.current;
        publish();
      }
    });
  }, [source, store, publish]);

  const record = useCallback((joint: string, before: number, after: number) => {
    if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
    history.current.length = cursor.current;
    history.current.push({ joint, before, after });
    if (history.current.length > MAX_DRAGS) history.current.shift();
    cursor.current = history.current.length;
    publish();
    notifyCompletedDrag(store, joint, before, after);
  }, [publish, store]);

  useEffect(() => {
    if (!source) return;
    recorders.set(store, record);
    return () => {
      if (recorders.get(store) === record) recorders.delete(store);
    };
  }, [source, store, record]);

  const apply = useCallback((redo: boolean) => {
    if (!source) return false;
    while (true) {
      const index = redo ? cursor.current : cursor.current - 1;
      const drag = history.current[index];
      if (!drag) return false;
      const { joint, before, after } = drag;
      let result: boolean | "stale";
      applying.current = true;
      try {
        result = restore(joint, redo ? after : before, redo ? before : after);
      } finally {
        applying.current = false;
      }
      if (result === "stale") {
        history.current.splice(index, 1);
        if (index < cursor.current) cursor.current--;
        publish();
        continue;
      }
      if (!result) return false;
      cursor.current += redo ? 1 : -1;
      publish();
      return true;
    }
  }, [source, restore, publish]);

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
  return { record, apply, restoreSavedHistory };
}
