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
