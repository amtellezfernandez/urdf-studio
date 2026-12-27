/** @vitest-environment jsdom */
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  readDraft: vi.fn(), storeDraft: vi.fn(), rememberDraft: vi.fn(), clearDraft: vi.fn(),
}));

vi.mock("@/app/pages/index/robotDraftStorage", () => storage);
vi.mock("./useNativeRobotDraft", () => ({ saveConvertedUrdf: vi.fn() }));

import { useLocalUrdfDraft } from "./useLocalUrdfDraft";
import { useJointStore } from "@/shared/store/useJointStore";

const POSE_KEY = "urdfstudio-local-urdf-pose";
const SAVED_ID = "recovered-draft-id";
const DRAFT = {
  content: "<robot name='recovered' />", filename: "recovered.urdf", savedAt: "2026-01-01T00:00:00Z",
  draftId: SAVED_ID, jointValues: { shoulder: 0.4 },
};

describe("useLocalUrdfDraft recovery identity", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    localStorage.clear();
    storage.readDraft.mockResolvedValue(DRAFT);
    storage.storeDraft.mockImplementation(() => new Promise<void>(() => {}));
    useJointStore.setState({ jointValues: {}, dragHistory: undefined });
  });

  afterEach(() => vi.restoreAllMocks());

  it("keeps recovered pose and history matched while the replacement draft save is pending", async () => {
    const history = { entries: [{ joint: "shoulder", before: 0.4, after: -0.05 }], cursor: 0 };
    localStorage.setItem(POSE_KEY, JSON.stringify({ draftId: SAVED_ID, values: { shoulder: 0.4 }, dragHistory: history }));
    let recover: (() => void) | undefined;
    let observedHistory: unknown;
    function Harness() {
      const [enabled, setEnabled] = useState(false);
      const [revision, setRevision] = useState(0);
      const [content, setContent] = useState("");
      const result = useLocalUrdfDraft({
        enabled, converted: false, hasEnteredWorkspace: false, content, loadRevision: revision,
        selectedJoint: null, filename: "recovered.urdf",
        loadUrdfText: (next) => { setContent(next); setRevision(value => value + 1); setEnabled(true); },
        onRecoverPose: (values) => {
          useJointStore.getState().setJointValues(values);
          observedHistory = useJointStore.getState().dragHistory;
        },
      });
      recover = result.recovery?.onRecover;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });
      expect(recover).toBeTypeOf("function");
      await act(async () => { recover?.(); });

      expect(observedHistory).toEqual(history);
      expect(useJointStore.getState().jointValues).toEqual({ shoulder: 0.4 });
      expect(storage.storeDraft).toHaveBeenCalled();
      const pose = JSON.parse(localStorage.getItem(POSE_KEY) ?? "null");
      expect(pose.draftId).toBe(SAVED_ID);
      expect(pose.values).toEqual({ shoulder: 0.4 });
      expect(pose.dragHistory).toEqual(history);
      expect(pose.dragHistory.cursor).toBe(0);
      expect(storage.storeDraft.mock.calls[0][1].draftId).toBe(SAVED_ID);
    } finally {
      act(() => root.unmount());
    }
  });

  it("assigns a fresh ID to a new enabled draft", async () => {
    const uuid = vi.spyOn(crypto, "randomUUID").mockReturnValue("11111111-1111-4111-8111-111111111111");
    function Harness() {
      useLocalUrdfDraft({
        enabled: true, converted: false, hasEnteredWorkspace: false, content: DRAFT.content,
        loadRevision: 0, selectedJoint: null, filename: "new.urdf",
        loadUrdfText: vi.fn(), onRecoverPose: vi.fn(),
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });
      expect(uuid).toHaveBeenCalled();
      expect(storage.storeDraft.mock.calls[0][1].draftId).toBe("11111111-1111-4111-8111-111111111111");
    } finally {
      act(() => root.unmount());
    }
  });
});
