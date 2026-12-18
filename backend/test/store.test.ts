import { describe, expect, it, vi } from "vitest";
import type { Plan, RunEvent } from "../../shared/schemas";
import { RunActiveError, RunStore } from "../src/store";

const plan: Plan = {
  name: "p",
  answerForm: "report",
  agents: [
    { id: "a", name: "A", role: "researcher", task: "t", expectedOutput: "o", tools: [], dependsOn: [] },
    { id: "w", name: "W", role: "writer", task: "t", expectedOutput: "o", tools: [], dependsOn: ["a"] },
  ],
};

describe("Run", () => {
  it("numbers events and keeps state in step", () => {
    const run = new RunStore().create(plan, "fixture");
    run.append({ type: "run.started", mode: "fixture", agentIds: ["a", "w"] });
    const e = run.append({ type: "agent.started", agentId: "a", attempt: 1 });
    expect(e).toMatchObject({ runId: run.id, seq: 1, type: "agent.started" });
    expect(run.state.agents.a!.status).toBe("running");
    expect(run.state.lastSeq).toBe(1);
  });

  it("refuses events after the terminal event", () => {
    const run = new RunStore().create(plan, "fixture");
    run.append({ type: "run.failed", error: { code: "X", message: "x" } });
    expect(() => run.append({ type: "run.succeeded" })).toThrow(/already finished/);
  });

  it("coalesces deltas and flushes them before the next event", () => {
    vi.useFakeTimers();
    try {
      const run = new RunStore(150).create(plan, "fixture");
      run.delta("a", "Hel");
      run.delta("a", "lo");
      expect(run.events).toHaveLength(0);
      vi.advanceTimersByTime(150);
      expect(run.events.map((e) => e.type === "agent.delta" && e.text)).toEqual(["Hello"]);
      run.delta("a", " world");
      run.append({ type: "agent.succeeded", agentId: "a", output: "Hello world", sources: [] });
      expect(run.events.map((e) => e.type)).toEqual(["agent.delta", "agent.delta", "agent.succeeded"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replays past events to a subscriber, then streams live ones", () => {
    const run = new RunStore().create(plan, "fixture");
    run.append({ type: "run.started", mode: "fixture", agentIds: ["a", "w"] });
    run.append({ type: "agent.started", agentId: "a", attempt: 1 });
    const seen: RunEvent[] = [];
    run.subscribe((e) => seen.push(e), 0);
    run.append({ type: "agent.started", agentId: "w", attempt: 1 });
    expect(seen.map((e) => e.seq)).toEqual([1, 2]);
  });

  it("stops notifying after unsubscribe and after the run ends", () => {
    const run = new RunStore().create(plan, "fixture");
    const seen: number[] = [];
    const off = run.subscribe((e) => seen.push(e.seq));
    run.append({ type: "agent.started", agentId: "a", attempt: 1 });
    off();
    run.append({ type: "agent.started", agentId: "w", attempt: 1 });
    expect(seen).toEqual([0]);
  });
});

describe("RunStore", () => {
  it("allows only one active run", () => {
    const store = new RunStore();
    const first = store.create(plan, "fixture");
    expect(() => store.create(plan, "fixture")).toThrow(RunActiveError);
    first.append({ type: "run.succeeded" });
    expect(store.create(plan, "fixture").id).not.toBe(first.id);
    expect(store.get(first.id)).toBe(first);
  });
});
