import { describe, expect, it } from "vitest";
import { closingMessage, conductorConversation, plannerSystemPrompt, plannerUserMessage, render, type ClosingAgentResult } from "../src/prompts";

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

  it("builds the conductor conversation from its rules, the goal and the plan", () => {
    const plan = { name: "p", answerForm: "answer" as const, agents: [] };
    const msgs = conductorConversation("Which is faster?", plan);
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant"]);
    expect(msgs[0]!.content).toMatch(/Close: after the agents finish/);
    expect(msgs[1]!.content).toContain("Which is faster?");
    expect(JSON.parse(msgs[2]!.content)).toEqual(plan);
  });
});

describe("closing message", () => {
  const results: ClosingAgentResult[] = [
    { id: "a", name: "A", status: "succeeded", attempt: 1, output: "Facts.", sources: [{ url: "https://a.example" }] },
    { id: "b", name: "B", status: "failed", attempt: 1, sources: [], problem: "Failed: timeout" },
  ];
  const base = { round: 1, results, canSendBack: true, canDeliver: false, maxSendBackAgents: 2 };

  it("lists every result with status, attempt, output and sources", () => {
    const m = closingMessage({ ...base, answerForm: "answer" });
    expect(m).toMatch(/^All agents have finished\./);
    expect(m).toContain('<result agent="A" id="a" status="succeeded" attempt="1">\nFacts.\nSources:\n- https://a.example\n</result>');
    expect(m).toContain('<result agent="B" id="b" status="failed" attempt="1">\nFailed: timeout\n</result>');
  });

  it("says what the conductor may do in each case", () => {
    expect(closingMessage({ ...base, answerForm: "answer" })).toMatch(/write the answer for the user[\s\S]*send_back instead[\s\S]*at most 2/);
    expect(closingMessage({ ...base, answerForm: "report", canDeliver: true })).toMatch(/call deliver_report/);
    expect(closingMessage({ ...base, answerForm: "report", canDeliver: false })).toMatch(/writer did not finish/);
    const last = closingMessage({ ...base, round: 2, answerForm: "answer", canSendBack: false });
    expect(last).toMatch(/^The agents you sent back/);
    expect(last).toMatch(/cannot send agents back any more/);
    expect(last).not.toMatch(/send_back instead/);
  });
});
