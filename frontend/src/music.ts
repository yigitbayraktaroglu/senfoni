import type { Role } from "../../shared/schemas";

// Two dotted-quarter beats per bar, three eighth notes per beat.
export const STEP = 60 / 76 / 3;
export type Note = [voice: Role, midi: number, steps: number, level: number];

// Bass, close piano voicing, sung line and lower harmony. Zero holds a rest.
// The second four bars answer the opening phrase and lead back to C.
const bars = [
  [36, [60, 64, 67], [72, 0, 76, 79, 0, 76], [64, 67]],
  [35, [59, 62, 67], [74, 0, 71, 74, 0, 0],  [67, 59]],
  [33, [60, 64, 69], [72, 0, 76, 81, 79, 76], [64, 69]],
  [29, [60, 65, 69], [77, 0, 0, 76, 0, 72],  [69, 60]],
  [40, [60, 64, 67], [76, 0, 79, 84, 0, 79], [67, 72]],
  [38, [62, 65, 69], [81, 0, 77, 74, 0, 72], [65, 62]],
  [29, [60, 65, 69], [69, 0, 72, 77, 0, 76], [60, 69]],
  [31, [59, 62, 67], [74, 0, 71, 67, 0, 71], [62, 59]],
] as const;

export type Accent = { voice: Role; kind: "search" | "success" | "failure" };

export function arrange(step: number, active: Role[], accents: Accent[] = []): Note[] {
  const [bass, chord, tune, harmony] = bars[Math.floor(step / 6) % bars.length]!;
  const i = step % 6;
  const notes: Note[] = [];
  const [lead = "writer", second, third] = active;
  const beat = i === 0 || i === 3;
  const melody = tune[i]!;
  const soft = active.length === 0;

  // The conductor keeps a quiet piano pulse through handoffs and review.
  if (i === 0) notes.push(["analyst", bass + 12, 5.6, .032]);
  if (i !== 0) {
    const key = [0, 1, 2, 0, 2, 1][i]!;
    notes.push(["writer", chord[key]!, 1.65, beat ? .019 : .013]);
  }
  if (melody) {
    const length = tune[i + 1] ? 1 : tune[i + 2] ? 2 : 3;
    const octave = lead === "analyst" || lead === "critic" ? -12 : 0;
    notes.push([lead, melody + octave, Math.min(6 - i, length), soft ? .019 : beat ? .04 : .029]);
  }
  if (second && beat) notes.push([second, harmony[i === 0 ? 0 : 1], 2.85, .022]);
  if (third && (i === 1 || i === 4)) notes.push([third, chord[i === 1 ? 0 : 2], 1.9, .017]);

  // A burst of simultaneous searches shares one beat instead of stacking identical notes.
  for (const { voice, kind } of accents) {
    const pitch = kind === "failure" ? chord[0] - 12 : kind === "success" ? chord[2] + 12 : chord[1] + 12;
    if (!notes.some(([v, key]) => v === voice && key === pitch)) {
      notes.push([voice, pitch, kind === "search" ? .75 : 1.45, .023]);
    }
  }
  return notes;
}

// A short dominant pickup followed by a major or minor tonic.
export function cadence(success: boolean): [number, Note][] {
  return [
    [0, ["analyst", 43, 1.5, .033]],
    [0, ["writer", 71, 1.2, .029]],
    [1, ["analyst", 48, 5, .034]],
    [1, ["critic", 55, 4, .024]],
    [1.25, ["writer", success ? 64 : 63, 5, .032]],
    [1.5, ["researcher", success ? 72 : 60, 5.5, .034]],
  ];
}
