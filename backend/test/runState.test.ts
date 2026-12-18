import { describe, expect, it } from "vitest";
import { applyEvent, initialRunState } from "../../shared/runState";
import type { RunEvent } from "../../shared/schemas";

let seq = 0;
const ev = (e: Record<string, unknown>) => ({ runId: "r1", seq: seq++, at: 1000 + seq, ...e }) as RunEvent;
const fold = (events: RunEvent[]) => events.reduce(applyEvent, initialRunState("r1", ["a", "b", "w"]));

describe("run state", () => {
  it("starts pending with every agent waiting", () => {
    const s = initialRunState("r1", ["a", "w"]);
    expect(s.status).toBe("pending");
    expect(Object.values(s.agents).map((a) => a.status)).toEqual(["waiting", "waiting"]);
  });

  it("follows a successful run", () => {
    seq = 0;
    const s = fold([
      ev({ type: "run.started", mode: "fixture", agentIds: ["a", "b", "w"] }),
      ev({ type: "agent.started", agentId: "a", attempt: 1 }),
      ev({ type: "agent.searched", agentId: "a", tool: "web_search", query: "q", sources: [{ url: "https://example.com" }] }),
      ev({ type: "agent.delta", agentId: "a", text: "Hel" }),
      ev({ type: "agent.delta", agentId: "a", text: "lo" }),
      ev({ type: "agent.succeeded", agentId: "a", output: "Hello.", sources: [{ url: "https://example.com" }] }),
      ev({ type: "conductor.closing", round: 1 }),
      ev({ type: "answer.delta", text: "Yes" }),
      ev({ type: "answer.delta", text: "." }),
      ev({ type: "answer.created", from: "conductor", bytes: 42 }),
      ev({ type: "run.succeeded" }),
    ]);
    expect(s).toMatchObject({
      status: "succeeded",
      mode: "fixture",
      reportBytes: 42,
      lastSeq: 10,
      answer: "Yes.",
      answerFrom: "conductor",
      conductor: { phase: "answered", round: 1 },
    });
    expect(s.agents.a).toMatchObject({ status: "succeeded", text: "Hello.", searches: [{ query: "q" }] });
    expect(s.agents.b!.status).toBe("waiting");
  });

  it("times calls and preserves usage through retries without counting replays or rejected requests", () => {
    const call = { agentId: "a", tool: "olostep_search", query: "test", callId: "one" };
    const start = ev({ ...call, type: "agent.toolStarted", at: 100 });
    const end = ev({ ...call, type: "agent.searched", sources: [], at: 900 });
    expect(fold([start]).agents.a!.activeTools).toHaveLength(1);
    const first = fold([start, start, end, end]);
    expect(first.agents.a!.activeTools).toEqual([]);
    expect(first.agents.a!.searches[0]!.duration).toBe(800);
    const state = fold([start, end, ev({ type: "agent.reset", agentId: "a" }),
      ev({ ...call, type: "agent.searched", sources: [], rejected: true }),
      ev({ type: "agent.searched", agentId: "a", tool: "web_search", query: "test", sources: [] })]);
    expect(state.toolCounts).toMatchObject({ grok: 1, olostep: 1 });
  });

  it("shows streamed text before success", () => {
    seq = 0;
    const s = fold([ev({ type: "agent.started", agentId: "a", attempt: 1 }), ev({ type: "agent.delta", agentId: "a", text: "Par" }), ev({ type: "agent.delta", agentId: "a", text: "tial" })]);
    expect(s.agents.a).toMatchObject({ status: "running", text: "Partial" });
  });

  it("records failure and skipped agents", () => {
    seq = 0;
    const s = fold([
      ev({ type: "agent.failed", agentId: "a", error: { code: "AGENT_TIMEOUT", message: "Took too long." } }),
      ev({ type: "agent.skipped", agentId: "w", reason: "dependency_failed", blockedBy: "a" }),
      ev({ type: "run.failed", error: { code: "CONDUCTOR_FAILED", message: "x" } }),
    ]);
    expect(s.agents.a).toMatchObject({ status: "failed", error: { code: "AGENT_TIMEOUT" } });
    expect(s.agents.w).toMatchObject({ status: "skipped", skipReason: "dependency_failed", blockedBy: "a" });
    expect(s.status).toBe("failed");
  });

  it("ignores duplicate and old events", () => {
    seq = 0;
    const delta = ev({ type: "agent.delta", agentId: "a", text: "x" });
    const s = [delta, delta].reduce(applyEvent, initialRunState("r1", ["a"]));
    expect(s.agents.a!.text).toBe("x");
  });

  it("does not mutate the previous state", () => {
    seq = 0;
    const before = initialRunState("r1", ["a"]);
    const after = applyEvent(before, ev({ type: "agent.started", agentId: "a", attempt: 1 }));
    expect(before.agents.a!.status).toBe("waiting");
    expect(after.agents.a!.status).toBe("running");
  });

  it("resets an agent the conductor sent back and counts its attempts", () => {
    seq = 0;
    const s = fold([
      ev({ type: "agent.started", agentId: "a", attempt: 1 }),
      ev({ type: "agent.failed", agentId: "a", error: { code: "PROVIDER_ERROR", message: "No." } }),
      ev({ type: "agent.skipped", agentId: "w", reason: "dependency_failed", blockedBy: "a" }),
      ev({ type: "conductor.closing", round: 1 }),
      ev({ type: "conductor.sentBack", round: 1, notes: [{ agentId: "a", note: "Try again." }] }),
      ev({ type: "agent.reset", agentId: "a", note: "Try again." }),
      ev({ type: "agent.reset", agentId: "w" }),
      ev({ type: "agent.started", agentId: "a", attempt: 2 }),
    ]);
    expect(s.agents.a).toMatchObject({ status: "running", attempt: 2, note: "Try again.", error: undefined });
    expect(s.agents.w).toMatchObject({ status: "waiting", skipReason: undefined, blockedBy: undefined, note: undefined });
    expect(s.conductor).toEqual({ phase: "sentBack", round: 1, notes: [{ agentId: "a", note: "Try again.", round: 1 }] });
  });

  it("drops a discarded answer and marks a delivered report", () => {
    seq = 0;
    const s = fold([
      ev({ type: "answer.delta", text: "Thinking" }),
      ev({ type: "answer.discarded" }),
      ev({ type: "answer.created", from: "writer", bytes: 10 }),
    ]);
    expect(s).toMatchObject({ answer: "", answerFrom: "writer", conductor: { phase: "delivered" } });
  });
});
