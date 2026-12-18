import { describe, expect, it } from "vitest";
import type { Agent, Plan, RunEvent } from "../../shared/schemas";
import { ProviderError, type CloseRequest, type CloseResult, type Provider, type WorkRequest } from "../src/provider";
import { executeRun, type SchedulerOptions } from "../src/scheduler";
import { RunStore, type Run } from "../src/store";

const agent = (id: string, dependsOn: string[] = []): Agent => ({
  id, name: id.toUpperCase(), role: id === "w" ? "writer" : "researcher", task: "t", expectedOutput: "o", tools: [], dependsOn,
});
/** A plan with an agent "w" is a report plan, otherwise an answer plan. */
const plan = (agents: Agent[]): Plan => ({
  name: "p", answerForm: agents.some((a) => a.id === "w") ? "report" : "answer", agents,
});

type Script = { ms?: number; fail?: boolean; failOnce?: boolean; hang?: boolean; ignoreAbort?: boolean };
/** The conductor's replies, in order; after the list it delivers the report or answers. */
type CloseScript = CloseResult | "text-then-tool" | "provider-error" | "hang";

/** Fake provider: each agent waits `ms`, then answers "<id> done", fails, or hangs. */
function fakeProvider(scripts: Record<string, Script> = {}, closes: CloseScript[] = []) {
  const requests: WorkRequest[] = [];
  const closeRequests: CloseRequest[] = [];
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
        if (s.fail || (s.failOnce && req.attempt === 1)) throw new ProviderError("Grok said no.");
        return { output: `${req.agent.id} done${req.attempt > 1 ? ` (attempt ${req.attempt})` : ""}`, sources: [{ url: `https://example.com/${req.agent.id}` }] };
      } finally {
        active--;
      }
    },
    async close(req, signal, emit) {
      closeRequests.push({ ...req, messages: [...req.messages] });
      const step = closes[closeRequests.length - 1];
      if (step === "hang") return new Promise<never>(() => {});
      if (step === "provider-error") throw new ProviderError("The conductor is unavailable.");
      if (step === "text-then-tool") {
        emit.delta("Let me think… ");
        emit.discard();
        return { kind: "deliver" };
      }
      if (step) return step;
      if (req.canDeliver) return { kind: "deliver" };
      emit.delta("The answer.");
      return { kind: "answer", text: "The answer." };
    },
  };
  return { provider, requests, closeRequests, maxActive: () => maxActive };
}

const options = (extra: Partial<SchedulerOptions> = {}): SchedulerOptions => ({
  writeReport: async (_run, result, outputs) => `# ${result.from}\n${result.text}\n${[...outputs.keys()].join(",")}`,
  ...extra,
});

async function runPlan(p: Plan, provider: Provider, extra: Partial<SchedulerOptions> = {}): Promise<Run> {
  const run = new RunStore(5).create(p, "fixture", "Compare a and b");
  await executeRun(run, provider, options(extra));
  return run;
}

const types = (run: Run, filter?: (e: RunEvent) => boolean) =>
  run.events.filter(filter ?? (() => true)).map((e) => ("agentId" in e ? `${e.type}:${e.agentId}` : e.type));

describe("executeRun", () => {
  it("shares the Olostep allowance across parallel workers and revisions, then resets it for a new run", async () => {
    const fake = fakeProvider({}, [{ kind: "send_back", notes: [{ agentId: "a", note: "Check again" }] }]);
    let used = 0;
    fake.provider.olostep = async () => {
      used++;
      return { results: [{ url: "https://example.com", text: "Sample" }] };
    };
    const search = (id: string): Agent => ({
      ...agent(id), operation: { name: "olostep_search", query: `phone ${id} facts`, urls: [] },
    });
    const run = await runPlan(plan([search("a"), search("b")]), fake.provider, { maxOlostepCalls: 2 });
    expect(used).toBe(2);
    expect(run.state.agents.a!.error?.message).toContain("budget");
    expect(run.state.toolCounts.olostep).toBe(2);
    expect(fake.requests).toHaveLength(0);
    await runPlan(plan([search("a")]), fake.provider, { maxOlostepCalls: 2 });
    expect(used).toBe(3);
  });

  it("runs independent agents in parallel and joins them", async () => {
    const fake = fakeProvider({ a: { ms: 30 }, b: { ms: 30 } });
    const run = await runPlan(plan([agent("a"), agent("b"), agent("w", ["a", "b"])]), fake.provider);

    const lifecycle = types(run, (e) => e.type === "agent.started" || e.type === "agent.succeeded");
    expect(lifecycle.slice(0, 2)).toEqual(["agent.started:a", "agent.started:b"]);
    expect(lifecycle.indexOf("agent.started:w")).toBeGreaterThan(lifecycle.indexOf("agent.succeeded:b"));
    expect(fake.maxActive()).toBe(2);
    expect(types(run).slice(-4)).toEqual(["agent.succeeded:w", "conductor.closing", "answer.created", "run.succeeded"]);
    expect(run.report).toBe("# writer\nw done\na,b,w");
    expect(run.state.status).toBe("succeeded");
  });

  it("passes only direct dependencies' outputs as inputs", async () => {
    const fake = fakeProvider();
    await runPlan(plan([agent("a"), agent("b", ["a"]), agent("w", ["b"])]), fake.provider);
    const w = fake.requests.find((r) => r.agent.id === "w")!;
    expect(w.inputs).toEqual([{ agentId: "b", name: "B", output: "b done", sources: [{ url: "https://example.com/b" }] }]);
    expect(w).toMatchObject({ isWriter: true, attempt: 1 });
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

  it("skips the dependents of a failed agent, keeps other branches running, and lets the conductor answer", async () => {
    const fake = fakeProvider({ a: { fail: true } });
    const p = plan([agent("a"), agent("b"), agent("a2", ["a"]), agent("b2", ["b"]), agent("w", ["a2", "b2"])]);
    const run = await runPlan(p, fake.provider, { maxSendBackRounds: 0 });

    expect(run.state.agents.a).toMatchObject({ status: "failed", error: { code: "PROVIDER_ERROR", message: "Grok said no." } });
    expect(run.state.agents.a2).toMatchObject({ status: "skipped", skipReason: "dependency_failed", blockedBy: "a" });
    expect(run.state.agents.b2!.status).toBe("succeeded");
    expect(run.state.agents.w).toMatchObject({ status: "skipped", blockedBy: "a" });
    // No writer output, so the conductor may not deliver and writes the result itself.
    expect(fake.closeRequests[0]).toMatchObject({ canDeliver: false, canSendBack: false });
    expect(fake.closeRequests[0]!.messages.at(-1)!.content).toMatch(/status="failed"[\s\S]*Failed: Grok said no\./);
    expect(run.state).toMatchObject({ status: "succeeded", answer: "The answer.", answerFrom: "conductor" });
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

  it("stops the agents at the run timeout and still lets the conductor answer, without send_back", async () => {
    const fake = fakeProvider({ a: { hang: true }, b: { hang: true }, c: { hang: true } });
    const p = plan([agent("a"), agent("b"), agent("c"), agent("d"), agent("w", ["a", "b", "c", "d"])]);
    const run = await runPlan(p, fake.provider, { runTimeoutMs: 40 });

    expect(["a", "b", "c"].map((id) => run.state.agents[id]!.error?.code)).toEqual(["RUN_TIMEOUT", "RUN_TIMEOUT", "RUN_TIMEOUT"]);
    expect(run.state.agents.d).toMatchObject({ status: "skipped", skipReason: "run_timeout" });
    expect(run.state.agents.w!.status).toBe("skipped");
    expect(fake.closeRequests[0]).toMatchObject({ canSendBack: false, canDeliver: false });
    expect(run.state.status).toBe("succeeded");
  });

  it("fails the run when the result cannot be written", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider().provider, {
      writeReport: async () => { throw new Error("disk full"); },
    });
    expect(run.state).toMatchObject({ status: "failed", error: { code: "REPORT_FAILED" } });
  });

  it("always ends with exactly one terminal event, last", async () => {
    const scenarios: Array<[Record<string, Script>, Partial<SchedulerOptions>, CloseScript[]]> = [
      [{}, {}, []],
      [{ a: { fail: true } }, {}, []],
      [{ a: { hang: true } }, { runTimeoutMs: 30 }, []],
      [{}, {}, [{ kind: "send_back", notes: [{ agentId: "a", note: "again" }] }]],
      [{}, { closeTimeoutMs: 20 }, ["hang"]],
      [{}, {}, ["provider-error"]],
    ];
    for (const [scripts, extra, closes] of scenarios) {
      const run = await runPlan(plan([agent("a"), agent("b"), agent("w", ["a", "b"])]), fakeProvider(scripts, closes).provider, extra);
      const terminal = run.events.filter((e) => e.type === "run.succeeded" || e.type === "run.failed");
      expect(terminal).toHaveLength(1);
      expect(run.events.at(-1)).toBe(terminal[0]);
      expect(run.events.map((e) => e.seq)).toEqual(run.events.map((_, i) => i));
    }
  });

  it("answers in an answer plan, streaming the conductor's text", async () => {
    const fake = fakeProvider();
    const run = await runPlan(plan([agent("a"), agent("b")]), fake.provider);
    expect(fake.closeRequests[0]).toMatchObject({ round: 1, canDeliver: false, canSendBack: true, goal: "Compare a and b" });
    expect(types(run)).toContain("answer.delta");
    expect(run.state).toMatchObject({ status: "succeeded", answer: "The answer.", answerFrom: "conductor", conductor: { phase: "answered" } });
    expect(run.report).toBe("# conductor\nThe answer.\na,b");
  });

  it("keeps one conductor conversation: rules, goal, plan, results, then its own replies", async () => {
    const fake = fakeProvider({}, [{ kind: "send_back", notes: [{ agentId: "a", note: "Cite a source." }] }, { kind: "answer", text: "Done." }]);
    await runPlan(plan([agent("a"), agent("b")]), fake.provider);
    const second = fake.closeRequests[1]!.messages;
    expect(second.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "assistant", "user"]);
    expect(second[0]!.content).toMatch(/You are the conductor of Senfoni/);
    expect(second[1]!.content).toMatch(/Compare a and b/);
    expect(JSON.parse(second[2]!.content)).toMatchObject({ answerForm: "answer" });
    expect(second[3]!.content).toMatch(/All agents have finished/);
    expect(second[4]!.content).toBe('send_back([{"agentId":"a","note":"Cite a source."}])');
    expect(second[5]!.content).toMatch(/ran again/);
    // Round 2 shows only the agents that ran again.
    expect(second[5]!.content).toMatch(/id="a"/);
    expect(second[5]!.content).not.toMatch(/id="b"/);
  });

  it("sends agents back with a note, re-runs them and their dependents, then closes again", async () => {
    const fake = fakeProvider({}, [{ kind: "send_back", notes: [{ agentId: "a", note: "Add prices." }] }]);
    const p = plan([agent("a"), agent("b"), agent("c", ["a"]), agent("w", ["c", "b"])]);
    const run = await runPlan(p, fake.provider);

    const again = fake.requests.filter((r) => r.attempt === 2).map((r) => r.agent.id);
    expect(again).toEqual(["a", "c", "w"]);
    expect(fake.requests.find((r) => r.agent.id === "a" && r.attempt === 2)!.retry).toEqual({ note: "Add prices.", previousOutput: "a done" });
    expect(fake.requests.find((r) => r.agent.id === "c" && r.attempt === 2)!.retry).toBeUndefined();
    expect(fake.requests.find((r) => r.agent.id === "c" && r.attempt === 2)!.inputs[0]!.output).toBe("a done (attempt 2)");
    expect(types(run, (e) => e.type === "agent.reset")).toEqual(["agent.reset:a", "agent.reset:c", "agent.reset:w"]);
    expect(run.state.agents.a).toMatchObject({ attempt: 2, note: "Add prices.", status: "succeeded" });
    expect(run.state.agents.b).toMatchObject({ attempt: 1 });
    expect(fake.closeRequests.map((r) => [r.round, r.canSendBack])).toEqual([[1, true], [2, false]]);
    expect(run.state).toMatchObject({ status: "succeeded", answerFrom: "writer", conductor: { phase: "delivered", round: 2 } });
    expect(run.state.conductor.notes).toEqual([{ agentId: "a", note: "Add prices.", round: 1 }]);
  });

  it("can retry a failed agent and bring its skipped dependents back", async () => {
    const fake = fakeProvider({ a: { failOnce: true } }, [{ kind: "send_back", notes: [{ agentId: "a", note: "Try again." }] }]);
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fake.provider);
    expect(fake.requests.find((r) => r.agent.id === "a" && r.attempt === 2)!.retry).toEqual({ note: "Try again." });
    expect(run.state.agents.w).toMatchObject({ status: "succeeded", attempt: 1 });
    expect(run.state.status).toBe("succeeded");
  });

  it("limits send_back to known agents and maxSendBackAgents", async () => {
    const notes = [
      { agentId: "ghost", note: "x" },
      { agentId: "a", note: " " },
      { agentId: "b", note: "one" },
      { agentId: "c", note: "two" },
      { agentId: "d", note: "three" },
    ];
    const fake = fakeProvider({}, [{ kind: "send_back", notes }]);
    const run = await runPlan(plan([agent("a"), agent("b"), agent("c"), agent("d")]), fake.provider);
    const sent = run.events.find((e) => e.type === "conductor.sentBack");
    expect(sent && "notes" in sent && sent.notes.map((n) => n.agentId)).toEqual(["b", "c"]);
  });

  it("does not send back past the limit: one more try without send_back", async () => {
    const back: CloseResult = { kind: "send_back", notes: [{ agentId: "a", note: "again" }] };
    const fake = fakeProvider({}, [back, back, { kind: "answer", text: "Final." }]);
    const run = await runPlan(plan([agent("a")]), fake.provider);
    expect(fake.closeRequests.map((r) => r.canSendBack)).toEqual([true, false, false]);
    expect(fake.closeRequests[2]!.messages.at(-1)!.content).toMatch(/could not be used: Agents cannot be sent back now/);
    expect(run.state).toMatchObject({ status: "succeeded", answer: "Final." });
  });

  it("clears text the conductor streamed before a tool call", async () => {
    const run = await runPlan(plan([agent("a"), agent("w", ["a"])]), fakeProvider({}, ["text-then-tool"]).provider);
    expect(types(run)).toContain("answer.discarded");
    expect(run.state).toMatchObject({ answer: "", answerFrom: "writer", status: "succeeded" });
  });

  it("fails the run when the conductor fails twice or times out", async () => {
    const failing = await runPlan(plan([agent("a")]), fakeProvider({}, ["provider-error", "provider-error"]).provider);
    expect(failing.state).toMatchObject({ status: "failed", error: { code: "CONDUCTOR_FAILED" } });
    const slow = await runPlan(plan([agent("a")]), fakeProvider({}, ["hang"]).provider, { closeTimeoutMs: 20 });
    expect(slow.state).toMatchObject({ status: "failed", error: { code: "CONDUCTOR_TIMEOUT" } });
  });
});
