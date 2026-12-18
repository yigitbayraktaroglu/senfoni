import { describe, expect, it } from "vitest";
import type { Agent, Plan, RunEvent } from "../../shared/schemas";
import { ProviderError, type Provider, type WorkRequest } from "../src/provider";
import { executeRun, type SchedulerOptions } from "../src/scheduler";
import { RunStore, type Run } from "../src/store";

const agent = (id: string, dependsOn: string[] = []): Agent => ({
  id, name: id.toUpperCase(), role: dependsOn.length ? "writer" : "researcher", task: "t", expectedOutput: "o", tools: [], dependsOn,
});
const plan = (agents: Agent[]): Plan => ({ name: "p", finalAgentId: agents.at(-1)!.id, agents });

type Script = { ms?: number; fail?: boolean; hang?: boolean; ignoreAbort?: boolean };

/** Fake provider: each agent waits `ms`, then answers "<id> done", fails, or hangs. */
function fakeProvider(scripts: Record<string, Script> = {}) {
  const requests: WorkRequest[] = [];
  let active = 0;
  let maxActive = 0;
  const provider: Provider = {
    mode: "fixture",
    draftPlan: async () => { throw new Error("unused"); },
    async work(req, signal, emit) {
      requests.push(req);
      active++;
      maxActive = Math.max(maxActive, active);
      const s = scripts[req.agent.id] ?? {};
      try {
        emit.searched("web_search", `query for ${req.agent.id}`, [{ url: `https://example.com/${req.agent.id}` }]);
        emit.delta(`${req.agent.id} `);
        await new Promise<void>((resolve, reject) => {
          if (s.hang) return; // never settles on its own
          const t = setTimeout(resolve, s.ms ?? 10);
          if (!s.ignoreAbort) signal.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
        });
        if (s.fail) throw new ProviderError("Grok said no.");
        return { output: `${req.agent.id} done`, sources: [{ url: `https://example.com/${req.agent.id}` }] };
      } finally {
        active--;
      }
    },
  };
  return { provider, requests, maxActive: () => maxActive };
}

const options = (extra: Partial<SchedulerOptions> = {}): SchedulerOptions => ({
  writeReport: async (_run, outputs) => `# Report\n${[...outputs.keys()].join(",")}`,
  ...extra,
});

async function runPlan(p: Plan, provider: Provider, extra: Partial<SchedulerOptions> = {}): Promise<Run> {
  const run = new RunStore(5).create(p, "fixture");
  await executeRun(run, provider, options(extra));
  return run;
}

const types = (run: Run, filter?: (e: RunEvent) => boolean) =>
  run.events.filter(filter ?? (() => true)).map((e) => ("agentId" in e ? `${e.type}:${e.agentId}` : e.type));

describe("executeRun", () => {
  it("runs independent agents in parallel and joins them", async () => {
    const fake = fakeProvider({ a: { ms: 30 }, b: { ms: 30 } });
    const run = await runPlan(plan([agent("a"), agent("b"), agent("w", ["a", "b"])]), fake.provider);

    const lifecycle = types(run, (e) => e.type === "agent.started" || e.type === "agent.succeeded");
    expect(lifecycle.slice(0, 2)).toEqual(["agent.started:a", "agent.started:b"]);
    expect(lifecycle.indexOf("agent.started:w")).toBeGreaterThan(lifecycle.indexOf("agent.succeeded:b"));
    expect(fake.maxActive()).toBe(2);
    expect(types(run).slice(-2)).toEqual(["report.created", "run.succeeded"]);
    expect(run.report).toBe("# Report\na,b,w");
    expect(run.state.status).toBe("succeeded");
  });

  it("passes only direct dependencies' outputs as inputs", async () => {
    const fake = fakeProvider();
    await runPlan(plan([agent("a"), agent("b", ["a"]), agent("w", ["b"])]), fake.provider);
    const w = fake.requests.find((r) => r.agent.id === "w")!;
    expect(w.inputs).toEqual([{ agentId: "b", name: "B", output: "b done", sources: [{ url: "https://example.com/b" }] }]);
    expect(w.isFinal).toBe(true);
    expect(fake.requests.find((r) => r.agent.id === "a")!.inputs).toEqual([]);
  });

  it("runs at most maxParallel agents at once", async () => {
    const fake = fakeProvider();
    const researchers = ["a", "b", "c", "d", "e"].map((id) => agent(id));
    await runPlan(plan([...researchers, agent("w", researchers.map((r) => r.id))]), fake.provider);
    expect(fake.maxActive()).toBe(3);
  });

  it("records searches and streamed text", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider().provider);
    expect(run.state.agents.a!.searches).toMatchObject([{ tool: "web_search", query: "query for a" }]);
    expect(types(run)).toContain("agent.delta:a");
  });

  it("skips the dependents of a failed agent and keeps other branches running", async () => {
    const fake = fakeProvider({ a: { fail: true } });
    const p = plan([agent("a"), agent("b"), agent("a2", ["a"]), agent("b2", ["b"]), agent("w", ["a2", "b2"])]);
    const run = await runPlan(p, fake.provider);

    expect(run.state.agents.a).toMatchObject({ status: "failed", error: { code: "PROVIDER_ERROR", message: "Grok said no." } });
    expect(run.state.agents.a2).toMatchObject({ status: "skipped", skipReason: "dependency_failed", blockedBy: "a" });
    expect(run.state.agents.b2!.status).toBe("succeeded");
    expect(run.state.agents.w).toMatchObject({ status: "skipped", blockedBy: "a" });
    expect(run.state).toMatchObject({ status: "failed", error: { code: "FINAL_AGENT_FAILED" } });
    expect(run.report).toBeUndefined();
  });

  it("fails an agent that exceeds its timeout", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider({ a: { hang: true } }).provider, { agentTimeoutMs: 30 });
    expect(run.state.agents.a).toMatchObject({ status: "failed", error: { code: "AGENT_TIMEOUT" } });
    expect(run.state.agents.w!.status).toBe("skipped");
  });

  it("does not wait for a provider that ignores its abort signal", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider({ a: { ms: 500, ignoreAbort: true } }).provider, { agentTimeoutMs: 20 });
    expect(run.state.agents.a!.error!.code).toBe("AGENT_TIMEOUT");
  });

  it("stops everything at the run timeout", async () => {
    const fake = fakeProvider({ a: { hang: true }, b: { hang: true }, c: { hang: true } });
    const p = plan([agent("a"), agent("b"), agent("c"), agent("d"), agent("w", ["a", "b", "c", "d"])]);
    const run = await runPlan(p, fake.provider, { runTimeoutMs: 40 });

    expect(["a", "b", "c"].map((id) => run.state.agents[id]!.error?.code)).toEqual(["RUN_TIMEOUT", "RUN_TIMEOUT", "RUN_TIMEOUT"]);
    expect(run.state.agents.d).toMatchObject({ status: "skipped", skipReason: "run_timeout" });
    expect(run.state.agents.w!.status).toBe("skipped");
    expect(run.state).toMatchObject({ status: "failed", error: { code: "RUN_TIMEOUT" } });
  });

  it("fails the run when the report cannot be written", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider().provider, {
      writeReport: async () => { throw new Error("disk full"); },
    });
    expect(run.state).toMatchObject({ status: "failed", error: { code: "REPORT_FAILED" } });
  });

  it("always ends with exactly one terminal event, last", async () => {
    const scenarios: Array<[Record<string, Script>, Partial<SchedulerOptions>]> = [
      [{}, {}],
      [{ a: { fail: true } }, {}],
      [{ a: { hang: true } }, { runTimeoutMs: 30 }],
    ];
    for (const [scripts, extra] of scenarios) {
      const run = await runPlan(plan([agent("a"), agent("b"), agent("w", ["a", "b"])]), fakeProvider(scripts).provider, extra);
      const terminal = run.events.filter((e) => e.type === "run.succeeded" || e.type === "run.failed");
      expect(terminal).toHaveLength(1);
      expect(run.events.at(-1)).toBe(terminal[0]);
      expect(run.events.map((e) => e.seq)).toEqual(run.events.map((_, i) => i));
    }
  });
});
