// The store and the standalone viewer frames share the same units and time base.
export function limitJointDelta(target, current, maxVelocity, lastTimestamp, now) {
  if (!Number.isFinite(maxVelocity) || maxVelocity <= 0) return target;
  const elapsed = (now - lastTimestamp) / 1000;
  const dt = Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0.001;
  const maxDelta = maxVelocity * dt;
  const delta = target - current;
  return Math.abs(delta) <= maxDelta ? target : current + Math.sign(delta) * maxDelta;
}

// A gesture owns its clock. Idle time before a press must never become travel credit.
export function createJointDrag(initial, velocity, apply, batch = false) {
  let current = initial;
  let target = initial;
  let last = performance.now();
  let frame = null;
  let stopped = false;

  function advance() {
    frame = null;
    const now = performance.now();
    const next = limitJointDelta(target, current, velocity, Math.max(last, now - 100), now);
    last = now;
    if (next !== current) {
      current = next;
      apply(next);
    }
    if (!stopped && current !== target) frame = requestAnimationFrame(advance);
  }

  return {
    move(value) {
      if (stopped || !Number.isFinite(value)) return;
      target = value;
      if (frame !== null) return;
      if (batch) frame = requestAnimationFrame(advance);
      else advance();
    },
    stop(flush = false) {
      if (stopped) return current;
      stopped = true;
      if (frame !== null) cancelAnimationFrame(frame);
      if (flush && current !== target) advance();
      return current;
    },
  };
}
