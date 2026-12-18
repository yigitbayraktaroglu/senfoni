import { useLayoutEffect, useRef } from "react";

export const SEAT_DELAY = .16;

// A completed run mounted from List must not replay its one-shot effects.
export function useSuccessTime(done: boolean, clock: { elapsedTime: number }) {
  const wasDone = useRef(done);
  const at = useRef(-Infinity);
  useLayoutEffect(() => {
    if (!done) at.current = -Infinity;
    else if (!wasDone.current) at.current = clock.elapsedTime;
    wasDone.current = done;
  }, [done, clock]);
  return at;
}

export function entrance(age: number) {
  const p = Math.min(1, Math.max(0, age / .38));
  return p * p * (3 - 2 * p);
}

export function bowAngle(age: number) {
  const p = (age - .2) / 1.65;
  return p > 0 && p < 1 ? .57 * Math.sin(Math.PI * p) ** 2 : 0;
}
