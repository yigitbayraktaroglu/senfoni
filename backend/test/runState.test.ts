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
      ev({ type: "agent.started", agentId: "a" }),
      ev({ type: "agent.searched", agentId: "a", tool: "web_search", query: "q", sources: [{ url: "https://example.com" }] }),
      ev({ type: "agent.delta", agentId: "a", text: "Hel" }),
      ev({ type: "agent.delta", agentId: "a", text: "lo" }),
      ev({ type: "agent.succeeded", agentId: "a", output: "Hello.", sources: [{ url: "https://example.com" }] }),
      ev({ type: "report.created", bytes: 42 }),
      ev({ type: "run.succeeded" }),
    ]);
    expect(s).toMatchObject({ status: "succeeded", mode: "fixture", reportBytes: 42, lastSeq: 7 });
    expect(s.agents.a).toMatchObject({ status: "succeeded", text: "Hello.", searches: [{ query: "q" }] });
    expect(s.agents.b!.status).toBe("waiting");
  });

  it("shows streamed text before success", () => {
    seq = 0;
    const s = fold([ev({ type: "agent.started", agentId: "a" }), ev({ type: "agent.delta", agentId: "a", text: "Par" }), ev({ type: "agent.delta", agentId: "a", text: "tial" })]);
    expect(s.agents.a).toMatchObject({ status: "running", text: "Partial" });
  });

  it("records failure and skipped agents", () => {
    seq = 0;
    const s = fold([
      ev({ type: "agent.failed", agentId: "a", error: { code: "AGENT_TIMEOUT", message: "Took too long." } }),
      ev({ type: "agent.skipped", agentId: "w", reason: "dependency_failed", blockedBy: "a" }),
      ev({ type: "run.failed", error: { code: "FINAL_AGENT_FAILED", message: "x" } }),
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
    const after = applyEvent(before, ev({ type: "agent.started", agentId: "a" }));
    expect(before.agents.a!.status).toBe("waiting");
    expect(after.agents.a!.status).toBe("running");
  });
});
