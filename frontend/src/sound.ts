import { useEffect, useRef, useState } from "react";
import type { Plan, Role, RunEvent } from "../../shared/schemas";

// Pitch in MIDI notes, relative harmonic strengths and attack in seconds.
// Bowed strings, horn and a fast piano attack match the instruments on stage.
const voices = {
  researcher: { pitch: 72, harmonics: [1, .42, .24, .12, .07], attack: .035 },
  analyst: { pitch: 48, harmonics: [1, .72, .21, .08], attack: .055 },
  critic: { pitch: 55, harmonics: [1, .27, .08], attack: .075 },
  writer: { pitch: 64, harmonics: [1, .34, .12, .04], attack: .006 },
};

type Note = [pitch: number, delay: number, duration: number];

export function score(event: RunEvent, plan: Plan): { voice: Role; notes: Note[] } | null {
  switch (event.type) {
    case "run.started":
      return { voice: "writer", notes: [[48, 0, .45], [55, .1, .45]] };
    case "run.succeeded":
      return { voice: "writer", notes: [[48, 0, 1.6], [55, .09, 1.5], [64, .18, 1.4], [72, .29, 1.5]] };
    case "run.failed":
      return { voice: "analyst", notes: [[53, 0, .55], [48, .24, .85]] };
    case "agent.started":
    case "agent.searched":
    case "agent.succeeded":
    case "agent.failed": {
      const agent = plan.agents.find((item) => item.id === event.agentId);
      if (!agent) return null;
      const voice = agent.role;
      const index = plan.agents.filter((item) => item.role === voice).indexOf(agent);
      const pitch = voices[voice].pitch + ([0, 7, 4, 12, -5, -12][index] ?? 0);
      if (event.type === "agent.failed") return { voice, notes: [[pitch, 0, .28], [pitch - 5, .15, .48]] };
      if (event.type === "agent.succeeded") return { voice, notes: [[pitch, 0, .28], [pitch + 5, .1, .38]] };
      if (event.type === "agent.searched") return { voice, notes: [[pitch + 7, 0, .21]] };
      return { voice, notes: [[pitch, 0, .42]] };
    }
    default:
      return null;
  }
}

function play(ctx: AudioContext, voice: Role, [pitch, delay, duration]: Note) {
  const { harmonics, attack } = voices[voice];
  const start = ctx.currentTime + delay;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(.035, start + attack);
  envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
  envelope.connect(ctx.destination);
  const oscillator = ctx.createOscillator();
  oscillator.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(harmonics.length + 1), new Float32Array([0, ...harmonics])));
  oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
  oscillator.connect(envelope);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

export function useSound() {
  const context = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [available, setAvailable] = useState(() => typeof AudioContext !== "undefined");

  function stop() {
    const current = context.current;
    context.current = null;
    if (current) void current.close().catch(() => {});
  }
  useEffect(() => stop, []);

  // Called in a click handler before any network request. Audio is optional.
  function unlock() {
    if (!available) return;
    try {
      const ctx = context.current ??= new AudioContext();
      void ctx.resume().catch(() => {
        if (context.current === ctx) setAvailable(false);
      });
    } catch {
      setAvailable(false);
    }
  }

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
    cue(event: RunEvent, plan: Plan) {
      const ctx = context.current;
      if (!enabled || !available || !ctx) return;
      const cue = score(event, plan);
      if (!cue) return;
      try {
        for (const note of cue.notes) play(ctx, cue.voice, note);
      } catch {
        stop();
        setAvailable(false);
      }
    },
  };
}
