import { useMemo, useRef, useState, type PointerEvent } from "react";
import { ChevronFirst, ChevronLast } from "lucide-react";
import { getJointColor } from "@/features/urdf/utils/jointColors";
import { lowerBound, type Motion } from "@/features/scenarios/waypointRecording";
import type { MotionEngine } from "./useWaypointRecorder";

export type MotionJoint = {
  name: string;
  path: string;
  lowerLimit?: number | null;
  upperLimit?: number | null;
};

type MotionTimelineProps = {
  motion: Motion;
  joints: MotionJoint[];
  previewTime: number;
  onSeek: (time: number) => void;
  editor?: Pick<MotionEngine, "move" | "remove">;
  compact?: boolean;
};

const percent = (time: number, duration: number) =>
  duration > 0 ? Math.min(1, Math.max(time / duration, 0)) * 100 : 0;
const clamp = (value: number, lower: number, upper: number) => Math.min(upper, Math.max(lower, value));

function displayPoints(keys: { time_s: number; value: number }[]) {
  if (keys.length <= 240) return keys;
  const stride = Math.ceil(keys.length / 120);
  const indexes = new Set<number>([0, keys.length - 1]);
  for (let start = 0; start < keys.length; start += stride) {
    const end = Math.min(keys.length, start + stride);
    let min = start, max = start;
    for (let i = start + 1; i < end; i++) {
      if (keys[i].value < keys[min].value) min = i;
      if (keys[i].value > keys[max].value) max = i;
    }
    indexes.add(start);
    indexes.add(end - 1);
    indexes.add(min);
    indexes.add(max);
  }
  return [...indexes].sort((a, b) => a - b).map(index => keys[index]);
}

function displayHandles<T>(points: T[]) {
  if (points.length <= 40) return points;
  return Array.from({ length: 40 }, (_, index) => points[Math.round(index * (points.length - 1) / 39)]);
}

export const MotionTimeline = ({
  motion, joints, previewTime, onSeek, editor, compact = false,
}: MotionTimelineProps) => {
  const frames = motion.frames;
  const [previewDrag, setPreviewDrag] = useState<{ index: number; id?: string; time: number; value?: number } | null>(null);
  const gesture = useRef<{
    pointerId: number; index: number; id?: string; startX: number; startY: number;
    startTime: number; startValue?: number; width: number; height: number; moved: boolean;
  } | null>(null);
  const jointByPath = useMemo(() => new Map(joints.map(joint => [joint.path, joint])), [joints]);
  const exactIndex = lowerBound(frames, previewTime);
  const previousIndex = exactIndex - 1;
  const nextIndex = exactIndex < frames.length && frames[exactIndex].time_s === previewTime ? exactIndex + 1 : exactIndex;
  const previous = frames[previousIndex]?.time_s < previewTime ? frames[previousIndex] : undefined;
  const next = frames[nextIndex];
  const curves = useMemo(() => {
    const palette = joints.map(joint => joint.name);
    return [...motion.curves].flatMap(([id, curve]) => {
      if (curve.keys.length < 2 || curve.max - curve.min <= 1e-8) return [];
      const joint = jointByPath.get(id);
      const name = joint?.name ?? id;
      const low = joint?.lowerLimit ?? curve.min;
      const high = joint?.upperLimit ?? curve.max;
      const span = high - low || 1;
      const points = displayPoints(curve.keys);
      return [{ id, name, low, high, color: getJointColor(name, palette.length ? palette : [...motion.curves.keys()]),
        points: points.map(key => ({ key, x: percent(key.time_s, motion.duration),
          y: 27 - clamp((key.value - low) / span, 0, 1) * 24 })),
        polyline: points.map(key => `${percent(key.time_s, motion.duration).toFixed(3)},${(27 - clamp((key.value - low) / span, 0, 1) * 24).toFixed(2)}`).join(" ") }];
    });
  }, [jointByPath, joints, motion]);
  const playhead = `${percent(previewTime, motion.duration)}%`;
  const row = "grid grid-cols-[minmax(0,28%)_minmax(0,1fr)] items-center gap-2 px-2";
  const scrub = (event: PointerEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width) onSeek(clamp((event.clientX - bounds.left) / bounds.width, 0, 1) * motion.duration);
  };
  const dragStart = (event: PointerEvent<HTMLElement>, index: number, startTime: number, id?: string, startValue?: number) => {
    const bounds = event.currentTarget.closest("[data-timeline-track]")?.getBoundingClientRect();
    if (!editor || !bounds) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, index, id, startX: event.clientX, startY: event.clientY,
      startTime, startValue, width: bounds.width, height: bounds.height, moved: false };
  };
  const getDragPreview = (active: NonNullable<typeof gesture.current>, clientX: number, clientY: number) => {
    const dx = clientX - active.startX, dy = clientY - active.startY;
    const time = Math.max(0, active.startTime + (active.width ? dx / active.width * motion.duration : 0));
    if (!active.id || active.startValue === undefined) return { index: active.index, time };
    const curve = motion.curves.get(active.id);
    const joint = jointByPath.get(active.id);
    const low = joint?.lowerLimit ?? curve?.min ?? active.startValue;
    const high = joint?.upperLimit ?? curve?.max ?? active.startValue;
    const value = Number.isFinite(high - low) && high > low && active.height
      ? clamp(active.startValue - dy / active.height * (30 / 24) * (high - low), low, high) : active.startValue;
    return { index: active.index, id: active.id, time, value };
  };
  const dragMove = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.startX, dy = event.clientY - active.startY;
    if (!active.moved && Math.hypot(dx, dy) < 3) return;
    active.moved = true;
    setPreviewDrag(getDragPreview(active, event.clientX, event.clientY));
  };
  const dragEnd = (event: PointerEvent<HTMLElement>, cancel = false) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (active.moved && !cancel) {
      const next = getDragPreview(active, event.clientX, event.clientY);
      editor?.move(active.index, next.time, next.id, next.value);
    }
    else if (!cancel) onSeek(active.startTime);
    gesture.current = null;
    setPreviewDrag(null);
  };

  return (
    <section className={`overflow-y-auto rounded-md border border-border/70 bg-background text-xs ${compact ? "h-full" : "h-56"}`} aria-label="Dope Sheet and Graph Editor">
      <div className={`sticky top-0 z-10 border-b bg-background py-1 ${row}`}>
        <div className="flex items-center justify-between gap-1">
          <button type="button" aria-label="Previous keyframe" disabled={!previous} onClick={() => previous && onSeek(previous.time_s)} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ChevronFirst size={14} /></button>
          {editor ? <label className="flex min-w-0 items-center gap-1"><span className="sr-only">Playhead time in seconds</span>
            <input aria-label="Playhead time in seconds" type="number" min="0" step="0.01" value={Number.isFinite(previewTime) ? previewTime : 0}
              onChange={event => { const time = Number(event.currentTarget.value); if (Number.isFinite(time)) onSeek(Math.max(0, time)); }}
              className="w-16 rounded border border-border bg-background px-1 text-center tabular-nums" />s</label>
            : <span className="truncate tabular-nums">{previewTime.toFixed(2)}s</span>}
          <button type="button" aria-label="Next keyframe" disabled={!next} onClick={() => next && onSeek(next.time_s)} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ChevronLast size={14} /></button>
        </div>
        <div className="relative h-10" data-timeline-track>
          <div className="pointer-events-none absolute inset-x-0 flex justify-between text-[10px] tabular-nums text-muted-foreground">
            <span>0s</span>{motion.duration > 0 && <><span>{(motion.duration / 2).toFixed(2)}s</span><span>{motion.duration.toFixed(2)}s</span></>}
          </div>
          <button type="button" aria-label="Scrub Dope Sheet" disabled={!motion.duration}
            className="absolute inset-0 w-full touch-none cursor-ew-resize"
            onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); scrub(event); }}
            onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event); }}
            onKeyDown={event => { if (event.key === "ArrowLeft" && previous) onSeek(previous.time_s); if (event.key === "ArrowRight" && next) onSeek(next.time_s); }} />
          <div className="pointer-events-none absolute bottom-0 h-5 w-px bg-primary" style={{ left: playhead }} />
          {frames.map((frame, index) => {
            const stride = Math.max(1, Math.ceil(frames.length / 80));
            if (index % stride !== 0 && index !== frames.length - 1) return null;
            const shownTime = previewDrag?.id === undefined && previewDrag?.index === index ? previewDrag.time : frame.time_s;
            return <button key={`${frame.time_s}-${index}`} type="button" aria-label={`Keyframe ${index + 1}, ${frame.time_s.toFixed(2)} seconds`}
              aria-pressed={frame.time_s === previewTime} className="absolute bottom-0 z-[1] grid h-5 w-3 -translate-x-1/2 place-items-center text-muted-foreground hover:text-foreground aria-pressed:text-amber-400"
              style={{ left: `${percent(shownTime, motion.duration)}%` }}
              onPointerDown={editor ? event => dragStart(event, index, frame.time_s) : undefined}
              onPointerMove={editor ? dragMove : undefined}
              onPointerUp={editor ? event => dragEnd(event) : undefined}
              onPointerCancel={editor ? event => dragEnd(event, true) : undefined}
              onKeyDown={editor ? event => { if (event.key === "Delete" || event.key === "Backspace") editor.remove(index); } : undefined}
              onClick={event => {
                if (!editor) onSeek(frame.time_s);
                else if (event.detail === 0) onSeek(frame.time_s);
              }}>
              <span className="h-2 w-2 rotate-45 rounded-[1px] bg-current" />
            </button>;
          })}
        </div>
      </div>
      {!curves.length && <div className="grid h-24 place-items-center px-3 text-center text-muted-foreground">
        {frames.length ? "Move a joint and set another key to see its curve." : "Set a key or record motion to see joint curves."}
      </div>}
      {curves.map(curve => <div className={`${row} border-b border-border/50`} key={curve.id}>
        <div className="flex items-center gap-1.5" title={curve.id}>
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: curve.color }} />
          <span className="truncate text-[11px]">{curve.name}</span>
        </div>
        <div className="relative" data-timeline-track>
          <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full" aria-label={curve.name}>
            <path d="M25 0V30M50 0V30M75 0V30" stroke="currentColor" className="text-border" vectorEffect="non-scaling-stroke" />
            <polyline points={previewDrag?.id === curve.id ? curve.points.map(point => {
              const drag = previewDrag?.id === curve.id && previewDrag.index === lowerBound(frames, point.key.time_s);
              const x = drag ? percent(previewDrag.time, motion.duration) : point.x;
              const y = drag && previewDrag.value !== undefined
                ? 27 - clamp((previewDrag.value - curve.low) / (curve.high - curve.low || 1), 0, 1) * 24 : point.y;
              return `${x.toFixed(3)},${y.toFixed(2)}`;
            }).join(" ") : curve.polyline} fill="none" stroke={curve.color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: playhead }} />
          {editor && displayHandles(curve.points).map(({ key, x, y }) => {
            const index = lowerBound(frames, key.time_s);
            const low = curve.low;
            const high = curve.high;
            return <button key={key.time_s} type="button" aria-label={`${curve.name} key at ${key.time_s.toFixed(2)} seconds, value ${key.value.toFixed(3)}`}
              className="absolute z-[1] h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background bg-current touch-none cursor-move focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
              style={{ left: `${previewDrag?.id === curve.id && previewDrag.index === index ? percent(previewDrag.time, motion.duration) : x}%`,
                top: `${((previewDrag?.id === curve.id && previewDrag.index === index && previewDrag.value !== undefined
                  ? 27 - clamp((previewDrag.value - low) / (high - low || 1), 0, 1) * 24 : y) / 30) * 100}%`, color: curve.color }}
              onPointerDown={event => dragStart(event, index, key.time_s, curve.id, key.value)}
              onPointerMove={dragMove}
              onPointerUp={event => dragEnd(event)}
              onPointerCancel={event => dragEnd(event, true)}
              onClick={event => { if (event.detail === 0) onSeek(key.time_s); }}
              onKeyDown={event => { if (event.key === "Delete" || event.key === "Backspace") editor.remove(index, curve.id); }} />;
          })}
        </div>
      </div>)}
    </section>
  );
};
