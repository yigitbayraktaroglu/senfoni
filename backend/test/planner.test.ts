import { describe, expect, it } from "vitest";
import { createFixtureProvider } from "../src/fixture";
import { PlanError, generatePlan } from "../src/planner";
import { ProviderError, type ChatMessage, type Provider } from "../src/provider";

const validPlan = JSON.stringify({
  name: "Two step",
  answerForm: "report",
  agents: [
    { id: "research", name: "Researcher", role: "researcher", task: "Find facts.", expectedOutput: "Facts", tools: ["web_search"], dependsOn: [] },
    { id: "writer", name: "Writer", role: "writer", task: "Write it up.", expectedOutput: "Report", tools: [], dependsOn: ["research"] },
  ],
});
const cyclicPlan = validPlan.replace('"dependsOn":[]', '"dependsOn":["writer"]');

/** A provider that returns the given drafts in order and records what it was sent. */
function scripted(...drafts: Array<string | Error>) {
  const calls: ChatMessage[][] = [];
  const provider: Provider = {
    mode: "grok",
    async draftPlan(messages) {
      calls.push(structuredClone(messages));
      const next = drafts.shift();
      if (next instanceof Error) throw next;
      return next ?? validPlan;
    },
    work: async () => { throw new Error("not used in planner tests"); },
    close: async () => { throw new Error("not used in planner tests"); },
  };
  return { provider, calls };
}

async function planError(p: Promise<unknown>): Promise<PlanError> {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(PlanError);
  return err as PlanError;
}

describe("generatePlan", () => {
  it("returns a valid plan on the first attempt", async () => {
    const { provider, calls } = scripted(validPlan);
    const res = await generatePlan(provider, "Compare phones");
    expect(res).toMatchObject({ attempts: 1, mode: "grok", order: ["research", "writer"], depths: { research: 0, writer: 1 } });
    expect(calls[0]!.at(-1)!.content).toContain('"""\nCompare phones\n"""');
  });

  it("sends the errors back once and accepts the corrected plan", async () => {
    const { provider, calls } = scripted(cyclicPlan, validPlan);
    const res = await generatePlan(provider, "goal");
    expect(res.attempts).toBe(2);
    const correction = calls[1]!;
    expect(correction.at(-2)).toEqual({ role: "assistant", content: cyclicPlan });
    expect(correction.at(-1)!.content).toMatch(/That plan is invalid:\n- The dependencies form a cycle/);
  });

  it("rejects an eight-agent draft and accepts a smaller corrected team", async () => {
    const draft = JSON.parse(validPlan);
    const agents = Array.from({ length: 8 }, (_, i) => ({ ...draft.agents[0], id: "worker_" + i }));
    const { provider, calls } = scripted(JSON.stringify({ name: "Large", answerForm: "answer", agents }), validPlan);
    const result = await generatePlan(provider, "Compare phones");
    expect(calls[1]!.at(-1)!.content).toContain("The plan has 8 agents; it needs 1 to 6.");
    expect(result.plan.agents).toHaveLength(2);
  });

  it("treats non-JSON output as invalid and retries", async () => {
    const { provider } = scripted("not json", validPlan);
    expect((await generatePlan(provider, "goal")).attempts).toBe(2);
  });

  it("sends both invalid drafts and their specific errors back before accepting draft three", async () => {
    const agent = JSON.parse(validPlan).agents[0];
    const draft = (query: string, urls: string[]) => JSON.stringify({
      name: "Pricing", answerForm: "answer", agents: [{ ...agent, id: "pricing_research", tools: [],
        operation: { name: "olostep_search", query, urls } }],
    });
    const first = draft("", []);
    const second = draft("phone pricing", ["https://example.com"]);
    const { provider, calls } = scripted(first, second, draft("phone pricing", []));
    provider.olostep = async () => { throw new Error("Planning must not execute a search"); };
    const plan = await generatePlan(provider, "Compare pricing");
    expect(plan.attempts).toBe(3);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.slice(2)).toEqual([
      { role: "assistant", content: first },
      { role: "user", content: expect.stringContaining("operation.query") },
      { role: "assistant", content: second },
      { role: "user", content: expect.stringContaining("operation.urls=[]") },
    ]);
  });

  it("gives up with PLAN_INVALID after three invalid drafts", async () => {
    const { provider, calls } = scripted("invalid", cyclicPlan, cyclicPlan, validPlan);
    const err = await planError(generatePlan(provider, "goal"));
    expect(err.code).toBe("PLAN_INVALID");
    expect(err.message).toMatch(/cycle/);
    expect(err.message).toContain("3 attempts");
    expect(calls).toHaveLength(3);
  });

  it("maps provider failures to PROVIDER_ERROR", async () => {
    const { provider } = scripted(new ProviderError("The Grok API request failed (503)."));
    const err = await planError(generatePlan(provider, "goal"));
    expect(err).toMatchObject({ code: "PROVIDER_ERROR", message: "The Grok API request failed (503)." });
  });

  it("times out with PLAN_TIMEOUT", async () => {
    const err = await planError(generatePlan(createFixtureProvider({ delayMs: 1000 }), "goal", { timeoutMs: 20 }));
    expect(err.code).toBe("PLAN_TIMEOUT");
  });

  it("returns a fixture plan in fixture mode: an answer, or a report when the goal asks for a document", async () => {
    const fixture = createFixtureProvider({ delayMs: 0 });
    const answer = await generatePlan(fixture, "Which phone lasts longer?");
    expect(answer).toMatchObject({ mode: "fixture", plan: { answerForm: "answer" } });
    const report = await generatePlan(fixture, "Write a buying guide");
    expect(report.plan.answerForm).toBe("report");
  });
});
