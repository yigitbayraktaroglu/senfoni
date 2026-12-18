import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Plan, Role } from "../../shared/schemas";
import { isTerminal, type RunState } from "../../shared/runState";
import { arrange, cadence, STEP, type Accent, type Note } from "./music";

const voices = {
  researcher: { harmonics: [1, .32, .16, .08, .04], attack: .04 },
  analyst: { harmonics: [1, .65, .21, .08], attack: .055 },
  critic: { harmonics: [1, .27, .08], attack: .075 },
  writer: { harmonics: [1, .34, .12, .04], attack: .008 },
};

function play(ctx: AudioContext, start: number, [voice, pitch, steps, level]: Note) {
  const { harmonics, attack } = voices[voice];
  const end = start + steps * STEP;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(level, start + attack);
  envelope.gain.exponentialRampToValueAtTime(level * (voice === "writer" ? .22 : .64), end - .08);
  envelope.gain.exponentialRampToValueAtTime(.0001, end + .06);
  envelope.connect(ctx.destination);
  const oscillator = ctx.createOscillator();
  oscillator.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(harmonics.length + 1), new Float32Array([0, ...harmonics])));
  oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
  oscillator.connect(envelope);
  oscillator.start(start);
  oscillator.stop(end + .06);
}

export function useSound(run: RunState | null, plan: Plan | undefined, disconnected: boolean) {
  const context = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [available, setAvailable] = useState(() => typeof AudioContext !== "undefined");
  const previous = useRef<RunState | null>(null);
  const accents = useRef<Accent[]>([]);
  const next = useRef(0);

  function stop() {
    const current = context.current;
    context.current = null;
    if (current) void current.close().catch(() => {});
  }
  useEffect(() => stop, []);

  function disable() {
    stop();
    setAvailable(false);
  }

  // Called in a click handler before any network request. Audio is optional.
  function unlock() {
    if (!available) return;
    try {
      const ctx = context.current ??= new AudioContext();
      void ctx.resume().catch(() => {
        if (context.current === ctx) disable();
      });
    } catch {
      disable();
    }
  }

  useEffect(() => {
    const last = previous.current;
    previous.current = run;
    if (!run || last?.runId !== run.runId || !enabled || disconnected) accents.current = [];
    if (!run || !plan || !enabled || disconnected || last === run) return;
    if (isTerminal(run.status)) {
      const ctx = context.current;
      if (!ctx || (last?.runId === run.runId && isTerminal(last.status))) return;
      const start = Math.max(ctx.currentTime, next.current);
      try {
        for (const [delay, note] of cadence(run.status === "succeeded")) play(ctx, start + delay * STEP, note);
      } catch {
        disable();
      }
      return;
    }
    for (const { id, role } of plan.agents) {
      const agent = run.agents[id];
      const before = last?.runId === run.runId ? last.agents[id] : undefined;
      if (!agent || agent === before) continue;
      if (agent.searches.length > (before?.searches.length ?? 0)) accents.current.push({ voice: role, kind: "search" });
      if (agent.status === "succeeded" || agent.status === "failed") {
        accents.current.push({ voice: role, kind: agent.status === "succeeded" ? "success" : "failure" });
      }
    }
  }, [run, plan, enabled, disconnected]);

  // Read the latest ensemble without restarting the musical clock for each text delta.
  const tick = useEffectEvent((step: number, at: number) => {
    const ctx = context.current;
    if (!ctx || !run || !plan) return;
    const active: Role[] = plan.agents.filter(({ id }) => run.agents[id]?.status === "running").map(({ role }) => role);
    try {
      for (const note of arrange(step, active, accents.current)) play(ctx, at, note);
      accents.current = [];
    } catch {
      disable();
    }
  });

  useEffect(() => {
    const ctx = context.current;
    if (!ctx || !enabled || !available || disconnected || run?.status !== "running") return;
    let step = 0;
    next.current = ctx.currentTime + .025;
    function schedule() {
      if (!ctx || ctx !== context.current) return;
      const now = ctx.currentTime;
      // Skip missed beats after a throttled tab instead of playing them all at once.
      if (next.current < now) {
        const skipped = Math.ceil((now - next.current) / STEP);
        step += skipped;
        next.current += skipped * STEP;
      }
      if (next.current <= now + .1) {
        tick(step++, next.current);
        next.current += STEP;
      }
    }
    schedule();
    const timer = window.setInterval(schedule, 30);
    return () => window.clearInterval(timer);
  }, [run?.runId, run?.status, enabled, available, disconnected]);

  return {
    enabled: available && enabled,
    available,
    toggle(active: boolean) {
      if (enabled) stop();
      else if (active) unlock();
      setEnabled(!enabled);
    },
    start() {
      if (enabled) unlock();
    },
  };
}
