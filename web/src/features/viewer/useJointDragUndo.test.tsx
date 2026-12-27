/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createStore } from "zustand";
import { recordSidebarDrag, useJointDragUndo } from "./useJointDragUndo";

it("discards redo after a sidebar edit even if the angle returns to its previous value", () => {
  const store = createStore(() => ({ jointValues: { wrist: 1 } }));
  const source = {};
  const edit = (wrist: number) => store.setState({ jointValues: { wrist } });
  let history: ReturnType<typeof useJointDragUndo>;
  function Harness() {
    history = useJointDragUndo(source, store, (_, target) => {
      edit(target);
      return true;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
  try {
    history!.record("wrist", 0, 1);
    edit(2);
    recordSidebarDrag(store, "wrist", 1, 2);
    expect(history!.apply(false)).toBe(true);
    expect(store.getState().jointValues.wrist).toBe(1);
    expect(history!.apply(false)).toBe(true);
    expect(store.getState().jointValues.wrist).toBe(0);
    expect(history!.apply(true)).toBe(true);
    expect(history!.apply(true)).toBe(true);
    expect(store.getState().jointValues.wrist).toBe(2);
    expect(history!.apply(false)).toBe(true);
    expect(history!.apply(false)).toBe(true);
    expect(history!.apply(true)).toBe(true);
    expect(history!.apply(false)).toBe(true);
    edit(0.5);
    edit(0);
    expect(history!.apply(true)).toBe(false);
    expect(store.getState().jointValues.wrist).toBe(0);
  } finally {
    act(() => root.unmount());
  }
});

it("keeps temporary restore failures retryable for undo and redo", () => {
  const store = createStore(() => ({ jointValues: { wrist: 1 } }));
  let available = false;
  let history: ReturnType<typeof useJointDragUndo>;
  function Harness() {
    history = useJointDragUndo({}, store, (_, target) => {
      if (!available) return false;
      store.setState({ jointValues: { wrist: target } });
      return true;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
  try {
    history!.record("wrist", 0, 1);
    expect(history!.apply(false)).toBe(false);
    expect(history!.apply(true)).toBe(false);
    available = true;
    expect(history!.apply(false)).toBe(true);
    expect(store.getState().jointValues.wrist).toBe(0);
    available = false;
    expect(history!.apply(true)).toBe(false);
    available = true;
    expect(history!.apply(true)).toBe(true);
    expect(store.getState().jointValues.wrist).toBe(1);
  } finally {
    act(() => root.unmount());
  }
});

it("prunes stale undo entries and continues to the next valid drag", () => {
  const store = createStore(() => ({ jointValues: { first: 1, missing: 1 } }));
  let history: ReturnType<typeof useJointDragUndo>;
  let persisted: { entries: { joint: string; before: number; after: number }[]; cursor: number } | undefined;
  function Harness() {
    history = useJointDragUndo({}, store, (joint, target, expected) => {
      if (joint === "missing") return "stale";
      if (store.getState().jointValues[joint] !== expected) return false;
      store.setState({ jointValues: { ...store.getState().jointValues, [joint]: target } });
      return true;
    }, undefined, value => { persisted = value; });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
  try {
    history!.record("first", 0, 1);
    history!.record("missing", 0, 1);
    expect(history!.apply(false)).toBe(true);
    expect(store.getState().jointValues).toEqual({ first: 0, missing: 1 });
    expect(persisted).toEqual({ entries: [{ joint: "first", before: 0, after: 1 }], cursor: 0 });
  } finally {
    act(() => root.unmount());
  }
});

it("prunes stale redo entries and continues to the next valid drag", () => {
  const store = createStore(() => ({ jointValues: { stale: 1, valid: 1 } }));
  let staleEnabled = false;
  let history: ReturnType<typeof useJointDragUndo>;
  let persisted: { entries: { joint: string; before: number; after: number }[]; cursor: number } | undefined;
  function Harness() {
    history = useJointDragUndo({}, store, (joint, target, expected) => {
      if (staleEnabled && joint === "stale") return "stale";
      if (store.getState().jointValues[joint] !== expected) return false;
      store.setState({ jointValues: { ...store.getState().jointValues, [joint]: target } });
      return true;
    }, undefined, value => { persisted = value; });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
  try {
    history!.record("stale", 0, 1);
    history!.record("valid", 0, 1);
    expect(history!.apply(false)).toBe(true);
    expect(history!.apply(false)).toBe(true);
    staleEnabled = true;
    expect(history!.apply(true)).toBe(true);
    expect(store.getState().jointValues).toEqual({ stale: 0, valid: 1 });
    expect(persisted).toEqual({ entries: [{ joint: "valid", before: 0, after: 1 }], cursor: 1 });
  } finally {
    act(() => root.unmount());
  }
});
