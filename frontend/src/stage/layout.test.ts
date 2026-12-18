import { describe, expect, it } from "vitest";
import { FRONT_RADIUS, MAX_SPAN, MIN_SEAT_GAP, ROW_GAP, stageLayout } from "./layout";

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe("stageLayout", () => {
  it("puts depth 0 on the front arc and each deeper row further back", () => {
    const layout = stageLayout(["a", "b", "c", "d"], { a: 0, b: 0, c: 1, d: 2 });
    expect(layout.radii).toEqual([FRONT_RADIUS, FRONT_RADIUS + ROW_GAP, FRONT_RADIUS + 2 * ROW_GAP]);
    expect(layout.extent).toBe(FRONT_RADIUS + 2 * ROW_GAP);
    for (const seat of Object.values(layout.seats)) {
      expect(Math.hypot(seat.x, seat.z)).toBeCloseTo(layout.radii[seat.depth]!);
      expect(seat.z).toBeLessThan(0);
    }
  });

  it("centres a lone agent behind the conductor", () => {
    const { seats } = stageLayout(["only"], { only: 0 });
    expect(seats.only!.x).toBeCloseTo(0);
    expect(seats.only!.z).toBeCloseTo(-FRONT_RADIUS);
    expect(seats.only!.facing).toBeCloseTo(0);
  });

  it("keeps execution order left to right, symmetric about the centre", () => {
    const { seats } = stageLayout(["a", "b", "c"], { a: 0, b: 0, c: 0 });
    expect(seats.a!.x).toBeLessThan(seats.b!.x);
    expect(seats.b!.x).toBeLessThan(seats.c!.x);
    expect(seats.a!.x).toBeCloseTo(-seats.c!.x);
    expect(dist(seats.a!, seats.b!)).toBeGreaterThan(MIN_SEAT_GAP * 0.95);
  });

  it("caps a crowded row at the widest span", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const { seats } = stageLayout(ids, Object.fromEntries(ids.map((id) => [id, 0])));
    const first = Math.atan2(seats.a!.x, -seats.a!.z);
    const last = Math.atan2(seats.f!.x, -seats.f!.z);
    expect(last - first).toBeCloseTo(MAX_SPAN);
  });

  it("turns every musician towards the conductor", () => {
    const { seats } = stageLayout(["a", "b"], { a: 0, b: 0 });
    for (const seat of Object.values(seats)) {
      // A figure facing +z, rotated by facing about y, looks along (sin, cos).
      const look = { x: Math.sin(seat.facing), z: Math.cos(seat.facing) };
      const toConductor = { x: -seat.x, z: -seat.z };
      const len = Math.hypot(toConductor.x, toConductor.z);
      expect(look.x).toBeCloseTo(toConductor.x / len);
      expect(look.z).toBeCloseTo(toConductor.z / len);
    }
  });
});
