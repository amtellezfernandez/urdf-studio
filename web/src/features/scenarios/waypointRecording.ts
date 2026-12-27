// Timeline columns are sparse. A missing joint has no key at that time.
// Only the scenario boundary needs a full pose at every waypoint.
export type RecordedKeyframe = {
  time_s: number;
  joints: Record<string, number>;
  attach?: string;
  detach?: boolean;
};

export type WaypointsDocument = { waypoints: RecordedKeyframe[] };
export type CurveKey = { time_s: number; value: number };
export type JointCurve = { keys: CurveKey[]; min: number; max: number };

export function appendCurveSample(curves: Map<string, JointCurve>, frame: RecordedKeyframe) {
  for (const [id, value] of Object.entries(frame.joints)) {
    if (!Number.isFinite(value)) continue;
    let curve = curves.get(id);
    if (!curve) {
      curve = { keys: [], min: value, max: value };
      curves.set(id, curve);
    }
    curve.keys.push({ time_s: frame.time_s, value });
    curve.min = Math.min(value, curve.min);
    curve.max = Math.max(value, curve.max);
  }
}

export const keyTime = (time: number) => Math.max(0, Math.round(time * 1000) / 1000);

export function lowerBound(keys: readonly { time_s: number }[], time: number) {
  let lo = 0, hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].time_s < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function insertKey(frames: RecordedKeyframe[], key: RecordedKeyframe) {
  const time_s = keyTime(key.time_s);
  const i = lowerBound(frames, time_s);
  const existing = frames[i]?.time_s === time_s ? frames[i] : undefined;
  const next = frames.slice();
  next.splice(i, existing ? 1 : 0, {
    ...existing, ...key, time_s, joints: { ...existing?.joints, ...key.joints },
  });
  return next;
}

export function compileMotion(input: RecordedKeyframe[]) {
  const frames: RecordedKeyframe[] = [];
  const curves = new Map<string, JointCurve>();
  // Recording and editing already keep frames ordered. Avoid copying and sorting
  // those arrays on every compile; imported documents still get sorted below.
  let ordered = true;
  for (let i = 1; i < input.length; i += 1) {
    if (input[i].time_s < input[i - 1].time_s) { ordered = false; break; }
  }
  const sorted = ordered ? input : [...input].sort((a, b) => a.time_s - b.time_s);
  for (const frame of sorted) {
    if (!Number.isFinite(frame.time_s)) continue;
    const time_s = keyTime(frame.time_s);
    const last = frames.at(-1);
    if (last?.time_s === time_s) {
      frames[frames.length - 1] = { ...last, ...frame, time_s, joints: { ...last.joints, ...frame.joints } };
    } else frames.push(time_s === frame.time_s ? frame : { ...frame, time_s });
  }
  for (const { time_s, joints } of frames) {
    appendCurveSample(curves, { time_s, joints });
  }
  const evaluate = (time: number) => {
    const pose: Record<string, number> = Object.create(null);
    for (const [id, { keys }] of curves) {
      const i = lowerBound(keys, time);
      const a = keys[i - 1], b = keys[i];
      if (!a || !b || b.time_s === time) pose[id] = (b ?? a).value;
      else pose[id] = a.value + (b.value - a.value) * ((time - a.time_s) / (b.time_s - a.time_s));
    }
    return pose;
  };
  return { frames, curves, evaluate, duration: frames.at(-1)?.time_s ?? 0 };
}

export type Motion = ReturnType<typeof compileMotion>;
export const interpolateWaypoints = (frames: RecordedKeyframe[], time: number) =>
  compileMotion(frames).evaluate(time);

export const waypointsDuration = (frames: RecordedKeyframe[]) =>
  frames.reduce((max, frame) => Math.max(max, frame.time_s), 0);

export function buildWaypointsDocument(input: RecordedKeyframe[]): WaypointsDocument {
  const motion = compileMotion(input);
  return { waypoints: motion.frames.map(({ time_s, attach, detach }) => ({
    time_s, joints: motion.evaluate(time_s),
    ...(attach && { attach }), ...(detach && { detach }),
  })) };
}
