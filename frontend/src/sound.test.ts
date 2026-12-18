import { describe, expect, it } from "vitest";
import { arrange, cadence, STEP, type Accent } from "./music";

describe("performance music", () => {
  it("plays through eight bars without requiring new events and returns to the first phrase", () => {
    const phrase = Array.from({ length: 48 }, (_, step) => arrange(step, ["researcher"]));
    expect(phrase.every((notes) => notes.length > 0)).toBe(true);
    expect(phrase[0]).not.toEqual(phrase[6]);
    expect(phrase[0]).toEqual(arrange(48, ["researcher"]));
    expect(phrase.flat().every(([, pitch, duration]) => pitch >= 40 && pitch <= 84 && duration * STEP > .16)).toBe(true);
  });

  it("keeps the tune and adds parts when other agents join", () => {
    const solo = arrange(0, ["researcher"]);
    const ensemble = arrange(0, ["researcher", "critic", "writer"]);
    expect(ensemble).toEqual(expect.arrayContaining(solo));
    expect(ensemble.some(([voice]) => voice === "critic")).toBe(true);
    expect(arrange(1, ["researcher", "critic", "analyst"]).some(([voice]) => voice === "analyst")).toBe(true);
    const unison = arrange(0, ["researcher", "researcher"]).filter(([voice]) => voice === "researcher");
    expect(new Set(unison.map(([, pitch]) => pitch)).size).toBe(2);
  });

  it("gives the conductor a quieter melody during review", () => {
    expect(arrange(0, []).at(-1)?.[3]).toBeLessThan(arrange(0, ["writer"]).at(-1)![3]);
  });

  it("merges identical search accents on the same beat", () => {
    const accent: Accent = { voice: "researcher", kind: "search" };
    const notes = arrange(1, ["researcher"], [accent, accent]);
    expect(notes).toHaveLength(arrange(1, ["researcher"]).length + 1);
    expect(notes.at(-1)?.[2]).toBeLessThan(1);
  });

  it("ends on C major for success and C minor for failure", () => {
    const ending = (success: boolean) => cadence(success).slice(2).map(([, note]) => note[1]);
    expect(ending(true)).toEqual([48, 55, 64, 72]);
    expect(ending(false)).toEqual([48, 55, 63, 60]);
  });
});
