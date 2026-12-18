import { describe, expect, it } from "vitest";
import { plannerSystemPrompt, plannerUserMessage, render } from "../src/prompts";

describe("prompt templates", () => {
  it("fills placeholders and leaves values unscanned", () => {
    expect(render("Hi {{name}}, {{n}}.", { name: "{{n}}", n: 3 })).toBe("Hi {{n}}, 3.");
  });

  it("throws on a placeholder without a value", () => {
    expect(() => render("{{missing}}", {})).toThrow(/\{\{missing\}\}/);
  });

  it("loads the planner prompts from files with every placeholder filled", () => {
    const p = plannerSystemPrompt(new Date("2026-12-18T12:00:00Z"));
    expect(p).toContain("Today is 2026-12-18.");
    expect(p).toContain("- web_search:");
    expect(p).not.toMatch(/\{\{|\n$/);
    expect(plannerUserMessage("Compare phones")).toBe('Goal:\n"""\nCompare phones\n"""');
  });
});
