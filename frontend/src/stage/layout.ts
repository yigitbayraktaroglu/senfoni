/**
 * Seat positions on the stage, computed from the plan. Pure, so it is tested without a browser.
 *
 * The conductor stands at the origin facing -z. Musicians sit on arcs behind it: depth 0 on the
 * nearest arc, each deeper row further back. The camera (the audience) looks over the conductor.
 */

export const FRONT_RADIUS = 3.4;
export const ROW_GAP = 2.8;
/** Smallest distance along the arc between two neighbouring seats. */
export const MIN_SEAT_GAP = 3.2;
/** Widest arc a row may use, in radians (150°). */
export const MAX_SPAN = (150 * Math.PI) / 180;

export interface Seat {
  id: string;
  depth: number;
  x: number;
  z: number;
  /** Rotation about y that turns a figure facing +z towards the conductor. */
  facing: number;
}

export interface StageLayout {
  seats: Record<string, Seat>;
  /** Arc radius per depth. */
  radii: number[];
  /** Radius of the deepest row: how far back the stage reaches. */
  extent: number;
  /** Widest seat from the centre line, for framing the camera. */
  halfWidth: number;
}

export function rowRadius(depth: number): number {
  return FRONT_RADIUS + depth * ROW_GAP;
}

/** Spreads the agents of each depth evenly on its arc, in execution order. */
export function stageLayout(order: readonly string[], depths: Readonly<Record<string, number>>): StageLayout {
  const maxDepth = order.reduce((max, id) => Math.max(max, depths[id] ?? 0), 0);
  const seats: Record<string, Seat> = {};
  const radii: number[] = [];

  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const radius = rowRadius(depth);
    radii.push(radius);
    const ids = order.filter((id) => (depths[id] ?? 0) === depth);
    const span = ids.length > 1 ? Math.min(MAX_SPAN, ((ids.length - 1) * MIN_SEAT_GAP) / radius) : 0;
    ids.forEach((id, index) => {
      const angle = ids.length > 1 ? -span / 2 + (span * index) / (ids.length - 1) : 0;
      const x = radius * Math.sin(angle);
      const z = -radius * Math.cos(angle);
      seats[id] = { id, depth, x, z, facing: Math.atan2(-x, -z) };
    });
  }

  const halfWidth = Object.values(seats).reduce((max, seat) => Math.max(max, Math.abs(seat.x)), 0);
  return { seats, radii, extent: radii[radii.length - 1] ?? FRONT_RADIUS, halfWidth };
}
