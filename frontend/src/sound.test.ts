import { describe, expect, it } from "vitest";
import { PlanSchema } from "../../shared/schemas";
import { score } from "./sound";

const base = { runId: "test", seq: 1, at: 1 };
const plan = PlanSchema.parse({
  name: "Ensemble",
  answerForm: "report",
  agents: ["researcher", "researcher", "analyst", "critic", "writer"].map((role, i) => ({
    id: "agent_" + i, name: role, role, task: "test", expectedOutput: "text", tools: [], dependsOn: [],
  })),
});

describe("performance sounds", () => {
  it("uses each role's voice and gives parallel researchers different pitches", () => {
    const cues = plan.agents.map(({ id }) =>
      score({ ...base, type: "agent.started", agentId: id, attempt: 1 }, plan));
    expect(cues.map((cue) => cue?.voice)).toEqual(plan.agents.map((agent) => agent.role));
    expect(cues[0]?.notes).not.toEqual(cues[1]?.notes);
  });

  it("plays a single short note for a search and ignores text and unknown agents", () => {
    const event = { ...base, agentId: "agent_0" };
    const cue = score({ ...event, type: "agent.searched", tool: "web_search", query: "test", sources: [] }, plan);
    expect(cue?.notes).toHaveLength(1);
    expect(cue?.notes[0]?.[2]).toBeLessThan(.3);
    expect(score({ ...event, type: "agent.delta", text: "hello" }, plan)).toBeNull();
    expect(score({ ...base, type: "agent.started", agentId: "missing", attempt: 1 }, plan)).toBeNull();
  });

  it("distinguishes the opening, finale and failure", () => {
    const start = score({ ...base, type: "run.started", mode: "fixture", agentIds: [] }, plan);
    const success = score({ ...base, type: "run.succeeded" }, plan);
    const failure = score({ ...base, type: "run.failed", error: { code: "TEST", message: "test" } }, plan);
    expect(start?.notes).toHaveLength(2);
    expect(success?.notes).toHaveLength(4);
    expect(failure?.notes).not.toEqual(start?.notes);
    expect(failure?.voice).toBe("analyst");
  });
});
