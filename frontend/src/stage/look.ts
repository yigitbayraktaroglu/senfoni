/** Colours and light levels for each state on stage. Same palette as styles.css. */
import { CanvasTexture, Color, SRGBColorSpace } from "three";
import type { AgentStatus } from "../../../shared/runState";

/** "planned" is the plan before Perform: seated and visible, not yet in the dark. */
export type SeatLook = AgentStatus | "planned";

export interface Look {
  body: string;
  emissive: string;
  emissiveIntensity: number;
  light: string;
  /** Spotlight intensity in candela (three.js physical lights). */
  intensity: number;
  /** Colour of the pool of light on the floor; null for none. */
  glow: string | null;
}

export const AMBER = "#e4a04a";
export const GREEN = "#9dcc86";
export const RED = "#f0a090";

export const LOOKS: Record<SeatLook, Look> = {
  planned: { body: "#8a7b6c", emissive: "#000000", emissiveIntensity: 0, light: "#d8c8b0", intensity: 26, glow: null },
  waiting: { body: "#4a4038", emissive: "#000000", emissiveIntensity: 0, light: "#9a8f80", intensity: 5, glow: null },
  running: { body: "#e0c9a4", emissive: "#f2b44b", emissiveIntensity: 0.22, light: "#ffc46b", intensity: 150, glow: AMBER },
  succeeded: { body: "#b4d8a2", emissive: "#2f6a28", emissiveIntensity: 0.18, light: "#c4ecae", intensity: 48, glow: GREEN },
  failed: { body: "#d08e80", emissive: "#7a2418", emissiveIntensity: 0.25, light: "#ff9480", intensity: 70, glow: RED },
  skipped: { body: "#2c2520", emissive: "#000000", emissiveIntensity: 0, light: "#000000", intensity: 0, glow: null },
};

/** Moves a colour towards a target, frame-rate independent. */
export function dampColor(current: Color, target: string, lambda: number, delta: number) {
  scratch.set(target);
  current.lerp(scratch, 1 - Math.exp(-lambda * delta));
}

export function damp(current: number, target: number, lambda: number, delta: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * delta));
}

const scratch = new Color();

let glowTexture: CanvasTexture | null = null;

/** A soft white radial gradient, drawn once in a canvas: no image files, works offline. */
export function getGlowTexture(): CanvasTexture {
  if (glowTexture) return glowTexture;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  glowTexture = new CanvasTexture(canvas);
  glowTexture.colorSpace = SRGBColorSpace;
  return glowTexture;
}
