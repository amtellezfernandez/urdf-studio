import { useMemo } from "react";
import { Circle, CircleDot, DiamondPlus, Pause, Play, Redo2, Undo2, Square, Trash2 } from "lucide-react";
import { MotionTimeline } from "./MotionTimeline";
import type { WaypointRecorderContext } from "./WaypointRecorderPanel";
import { compileMotion, keyTime } from "./waypointRecording";
import { useViewerPlaybackStore } from "@/shared/store/useViewerPlaybackStore";

type MotionDockProps = {
  context: Pick<WaypointRecorderContext, "engine" | "motionJoints">;
  expanded?: boolean;
};

export const MotionDock = ({ context: { engine, motionJoints }, expanded }: MotionDockProps) => {
  const { motion, mode, time, autoKey, canUndo, canRedo } = engine.useMotion();
  const frames = useViewerPlaybackStore(state => state.activeFramePlayback?.frames);
  const external = !motion.frames.length && !!frames?.length;
  const frameIndex = useViewerPlaybackStore(state => external ? state.currentFrame : 0);
  const sample = useMemo(() => external && frames
    ? compileMotion(frames.map(frame => ({ time_s: keyTime(frame.timestamp / 1000), joints: frame.joints })))
    : null, [external, frames]);
  const seek = (t: number) => {
    if (!sample || !frames) return engine.seek(t);
    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    frames.forEach((frame, index) => {
      const distance = Math.abs(keyTime(frame.timestamp / 1000) - t);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    useViewerPlaybackStore.getState().setFrame(nearestIndex);
  };
  const recording = mode === "record";
  const playing = mode === "play";
  const actions = [
    { label: recording ? "Stop recording" : "Record", Icon: recording ? Square : Circle,
      run: recording ? engine.stop : engine.startRecording, active: recording },
    { label: "Auto Key", Icon: CircleDot, run: engine.toggleAuto, active: autoKey, disabled: recording || external },
    { label: "Insert or replace pose key", Icon: DiamondPlus, run: engine.addKeyframe, disabled: recording },
    { label: playing ? "Pause" : "Play", Icon: playing ? Pause : Play,
      run: playing ? engine.stop : engine.replay, disabled: !motion.frames.length || recording },
    { label: "Undo motion", Icon: Undo2, run: engine.undo, disabled: !canUndo },
    { label: "Redo motion", Icon: Redo2, run: engine.redo, disabled: !canRedo },
    { label: "Clear motion", Icon: Trash2, run: engine.clear, disabled: !motion.frames.length },
  ];
  return (
    <section className={expanded ? "space-y-2" : "h-[244px] shrink-0 border-t bg-background p-2"} aria-label="Motion dock">
      <div className="mx-auto flex h-full max-w-[96rem] flex-col gap-1">
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs">
          {actions.map(({ label, Icon, run, disabled, active }) => (
            <button type="button" key={label} aria-label={label} title={label} disabled={disabled}
              aria-pressed={active} onClick={run}
              className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 hover:bg-muted disabled:opacity-30 aria-pressed:bg-red-500/20 aria-pressed:text-red-400">
              <Icon size={15} />
              {Icon === DiamondPlus ? "Key" : Icon === CircleDot ? "Auto" : null}
            </button>
          ))}
          <span className="ml-auto pr-1 text-[11px] tabular-nums text-muted-foreground">
            {sample ? `${frames?.length} frames` : `${motion.frames.length} keys`}
          </span>
        </div>
        <div className="min-h-0 flex-1">
          <MotionTimeline motion={sample ?? motion} joints={motionJoints}
            previewTime={sample ? keyTime((frames?.[frameIndex]?.timestamp ?? 0) / 1000) : time}
            onSeek={seek} editor={sample || recording ? undefined : engine}
            compact={!expanded} />
        </div>
      </div>
    </section>
  );
};
