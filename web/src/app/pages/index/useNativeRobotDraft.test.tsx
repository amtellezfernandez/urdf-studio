/** @vitest-environment jsdom */
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  readDraft: vi.fn(), storeDraft: vi.fn(), rememberDraft: vi.fn(), clearDraft: vi.fn(),
}));

vi.mock("@/app/pages/index/robotDraftStorage", () => storage);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { useNativeRobotDraft } from "./useNativeRobotDraft";
import { useNativeRobotStructureStore } from "@/features/layout/page/nativeRobotStructure";
import type { NativeRobotSource } from "@/features/layout/page/NativeRobotViewer";

const POSE_KEY = "urdfstudio-native-draft-pose";
const SAVED_ID = "recovered-native-draft";
const SAVED_HISTORY = { entries: [{ joint: "shoulder", before: 0.4, after: -0.05 }], cursor: 0 };
const CHECKPOINT = { jointValues: { shoulder: 0.4 }, selectedPath: "shoulder", jointEdits: {} };

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

describe("useNativeRobotDraft pending save identity", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    localStorage.clear();
    useNativeRobotStructureStore.setState({
      structure: null, selectedPath: null, hiddenPaths: new Set(), jointValues: {}, initialJointValues: {},
      jointEdits: {}, dragHistory: undefined,
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each(["MJCF", "USD"] as const)("keeps redo, revert, and fresh %s drafts isolated while saves are pending", async (format) => {
    storage.readDraft.mockResolvedValue({
      format, primaryPath: format === "MJCF" ? "robot.xml" : "robot.usda", label: "robot",
      files: [], draftId: SAVED_ID, jointValues: { shoulder: 0.1 }, selectedPath: null,
      dragHistory: SAVED_HISTORY, jointEdits: {}, checkpoint: CHECKPOINT, savedAt: "2026-01-01T00:00:00Z",
    });
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ];
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => ids.shift() as ReturnType<typeof crypto.randomUUID>);
    const pending = [deferred<void>(), deferred<void>(), deferred<void>()];
    let writeIndex = 0;
    storage.storeDraft.mockImplementation(() => pending[writeIndex++].promise);
    let recover: (() => void) | undefined;
    let revert: (() => void) | undefined;
    let recoveredSource: NativeRobotSource | null = null;
    let setSource!: (source: NativeRobotSource | null) => void;

    function Harness() {
      const [source, updateSource] = useState<NativeRobotSource | null>(null);
      setSource = updateSource;
      const result = useNativeRobotDraft({
        onRecoverUrdf: vi.fn(), hasEnteredWorkspace: false, nativeRobotSource: source,
        setHasWorldOnlyContent: vi.fn(), setNativeRobotSource: updateSource,
      });
      recover = result.recoverNativeRobot;
      revert = result.revertNative;
      if (source) recoveredSource = source;
      return null;
    }

    const root = createRoot(document.createElement("div"));
    try {
      localStorage.setItem(POSE_KEY, JSON.stringify({
        draftId: SAVED_ID, values: { shoulder: 0.4 }, selectedPath: "shoulder",
        jointEdits: {}, dragHistory: SAVED_HISTORY,
      }));
      await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });
      await act(async () => { recover?.(); await Promise.resolve(); });

      expect(recoveredSource?.format).toBe(format);
      expect(recoveredSource?.dragHistory).toEqual(SAVED_HISTORY);
      expect(recoveredSource?.jointValues).toEqual({ shoulder: 0.4 });
      expect(storage.storeDraft.mock.calls[0][1].draftId).toBe(SAVED_ID);
      expect(storage.storeDraft.mock.calls[0][1].jointValues).toEqual({ shoulder: 0.4 });
      expect(JSON.parse(localStorage.getItem(POSE_KEY) ?? "null").draftId).toBe(SAVED_ID);

      // Apply the recovered redo through the native store while its initial draft write is pending.
      useNativeRobotStructureStore.getState().setStructure({
        joints: [{ path: "shoulder", name: "shoulder", parentPath: null, group: "arm", typeName: "hinge", jointType: "revolute", lowerLimit: -1, upperLimit: 1 }],
        links: [], hierarchy: [],
      });
      useNativeRobotStructureStore.getState().setJointValues({ shoulder: 0.4 });
      useNativeRobotStructureStore.getState().setJointValues({ shoulder: -0.05 });
      useNativeRobotStructureStore.getState().setDragHistory({
        entries: SAVED_HISTORY.entries, cursor: 1,
      });
      const redoPose = JSON.parse(localStorage.getItem(POSE_KEY) ?? "null");
      expect(redoPose.draftId).toBe(SAVED_ID);
      expect(redoPose.values).toEqual({ shoulder: -0.05 });
      expect(redoPose.dragHistory.cursor).toBe(1);

      await act(async () => { revert?.(); await Promise.resolve(); });
      expect(recoveredSource?.viewerRevision).toBe(1);
      expect(recoveredSource?.dragHistory).toBeUndefined();
      expect(recoveredSource?.jointValues).toEqual(CHECKPOINT.jointValues);
      expect(storage.storeDraft.mock.calls[1][1].draftId).toBe("11111111-1111-4111-8111-111111111111");
      expect(storage.storeDraft.mock.calls[1][1].dragHistory).toBeUndefined();

      const freshSource: NativeRobotSource = {
        format, primaryPath: format === "MJCF" ? "fresh.xml" : "fresh.usda", label: "fresh",
        files: [new File(["fresh"], format === "MJCF" ? "fresh.xml" : "fresh.usda")], jointValues: { elbow: 0.2 },
      };
      await act(async () => { setSource(freshSource); await Promise.resolve(); });
      expect(storage.storeDraft.mock.calls[2][1].draftId).toBe("22222222-2222-4222-8222-222222222222");
      expect(storage.storeDraft.mock.calls[2][1].primaryPath).toBe(freshSource.primaryPath);
      expect(storage.storeDraft.mock.calls[2][1].dragHistory).toBeUndefined();
      act(() => useNativeRobotStructureStore.getState().setStructure({
        joints: [{ path: "elbow", name: "elbow", parentPath: null, group: "arm", typeName: "hinge", jointType: "revolute", lowerLimit: -1, upperLimit: 1, initialValue: 0.2 }],
        links: [], hierarchy: [],
      }));
      expect(JSON.parse(localStorage.getItem(POSE_KEY) ?? "null").draftId).toBe("22222222-2222-4222-8222-222222222222");

      pending[0].resolve();
      await act(async () => { await Promise.resolve(); });
      expect(storage.rememberDraft).not.toHaveBeenCalledWith("source", SAVED_ID);
    } finally {
      act(() => root.unmount());
    }
  });

  it.each([
    {
      label: "matching pose ID restores selected joint and cursor-zero history",
      poseDraftId: SAVED_ID,
      poseValues: { shoulder: 0.4, elbow: 0.2 },
      poseSelectedJoint: "elbow",
      poseHistory: { entries: [{ joint: "shoulder", before: 0.4, after: -0.05 }], cursor: 0 },
      expectedValues: { shoulder: 0.4, elbow: 0.2 },
      expectedSelectedJoint: "elbow",
      expectedHistory: { entries: [{ joint: "shoulder", before: 0.4, after: -0.05 }], cursor: 0 },
    },
    {
      label: "stale pose ID uses snapshot selection and history",
      poseDraftId: "stale-pose-id",
      poseValues: { shoulder: -0.8, elbow: 0.6 },
      poseSelectedJoint: "elbow",
      poseHistory: { entries: [{ joint: "shoulder", before: 0.3, after: -0.8 }], cursor: 0 },
      expectedValues: { shoulder: 0.3 },
      expectedSelectedJoint: "shoulder",
      expectedHistory: { entries: [{ joint: "shoulder", before: 0.1, after: 0.3 }], cursor: 1 },
    },
  ])("converted URDF recovery: $label", async ({
    poseDraftId, poseValues, poseSelectedJoint, poseHistory,
    expectedValues, expectedSelectedJoint, expectedHistory,
  }) => {
    const snapshotHistory = { entries: [{ joint: "shoulder", before: 0.1, after: 0.3 }], cursor: 1 };
    storage.readDraft.mockResolvedValue({
      format: "URDF", primaryPath: "converted.urdf", label: "converted.urdf", urdf: "<robot />", files: [],
      draftId: SAVED_ID, jointValues: { shoulder: 0.3 }, dragHistory: snapshotHistory,
      selectedJoint: "shoulder", urdfCheckpoint: { content: "<robot />", jointValues: { shoulder: 0.1 } },
      savedAt: "2026-01-01T00:00:00Z",
    });
    localStorage.setItem("urdfstudio-local-urdf-pose", JSON.stringify({
      draftId: poseDraftId, values: poseValues, selectedJoint: poseSelectedJoint, dragHistory: poseHistory,
    }));
    let recover: (() => void) | undefined;
    const onRecoverUrdf = vi.fn();
    function Harness() {
      const result = useNativeRobotDraft({
        onRecoverUrdf, hasEnteredWorkspace: false, nativeRobotSource: null,
        setHasWorldOnlyContent: vi.fn(), setNativeRobotSource: vi.fn(),
      });
      recover = result.recoverNativeRobot;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });
      await act(async () => { recover?.(); });

      expect(onRecoverUrdf).toHaveBeenCalledWith(expect.objectContaining({
        jointValues: expectedValues, selectedJoint: expectedSelectedJoint, dragHistory: expectedHistory, draftId: SAVED_ID,
      }));
    } finally {
      act(() => root.unmount());
    }
  });
});
