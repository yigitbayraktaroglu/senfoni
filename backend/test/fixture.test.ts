import { describe, expect, it } from "vitest";
import { createFixtureProvider } from "../src/fixture";
import { generatePlan } from "../src/planner";
import { executeRun } from "../src/scheduler";
import { RunStore } from "../src/store";

const provider = createFixtureProvider({ delayMs: 0, speed: 0.01 });

async function runGoal(goal: string) {
  const { plan } = await generatePlan(provider, goal);
  const run = new RunStore(5).create(plan, "fixture", goal);
  await executeRun(run, provider, { writeReport: async (_r, result) => result.text });
  return run;
}

const attempts = (run: Awaited<ReturnType<typeof runGoal>>) =>
  Object.fromEntries(Object.values(run.state.agents).map((a) => [a.id, `${a.status}/${a.attempt}`]));

describe("fixture provider", () => {
  it("shows all four Olostep operations without external requests", async () => {
    const run = await runGoal("Olostep guide");
    expect(run.state.status).toBe("succeeded");
    const calls = run.events.filter((e) => e.type === "agent.searched");
    expect(calls.map((e) => e.tool).sort()).toEqual([
      "olostep_batch", "olostep_crawl", "olostep_scrape", "olostep_search", "x_search",
    ]);
  });

  it("revises only analysis and writing when the original Olostep evidence is sufficient", async () => {
    const run = await runGoal("Olostep guide retry");
    expect(run.state.status).toBe("succeeded");
    expect(run.state.toolCounts.olostep).toBe(4);
    expect(run.state.agents.spec_analyst!.attempt).toBe(2);
    expect(run.state.agents.guide_writer!.attempt).toBe(2);
    expect(run.state.agents.iphone_specs!.attempt).toBe(1);
    expect(run.state.agents.iphone_specs!.searches[0]!.query).toBe(run.state.agents.find_iphone!.sources[0]!.url);
  });

  it("runs the report plan and the conductor delivers the writer's guide", async () => {
    const run = await runGoal("Compare two phones and write a buying guide");
    expect(run.state).toMatchObject({ status: "succeeded", answerFrom: "writer", conductor: { phase: "delivered", round: 1 } });
    expect(Object.values(run.state.agents).every((a) => a.status === "succeeded")).toBe(true);
    expect(run.state.agents.galaxy_specs!.searches).toHaveLength(2);
    expect(run.events.filter((e) => e.type === "agent.delta").length).toBeGreaterThan(5);
    expect(run.report).toMatch(/^# iPhone 17 Pro vs Galaxy S26 Ultra/);
    expect(run.report).toMatch(/synthetic demo data/);
  });

  it("answers a question without a writer: the conductor streams the answer", async () => {
    const run = await runGoal("Which phone has the better battery?");
    expect(Object.keys(run.state.agents)).toEqual(["iphone_specs", "galaxy_specs"]);
    expect(run.state).toMatchObject({ status: "succeeded", answerFrom: "conductor", conductor: { phase: "answered" } });
    expect(run.state.answer).toMatch(/Galaxy S26 Ultra lasts longer/);
    expect(run.events.filter((e) => e.type === "answer.delta").length).toBeGreaterThan(1);
  });

  it("sends one agent back for a goal with 'retry'", async () => {
    const run = await runGoal("Which phone lasts longer? retry");
    expect(attempts(run)).toEqual({ iphone_specs: "succeeded/2", galaxy_specs: "succeeded/1" });
    expect(run.state.agents.iphone_specs!.note).toMatch(/second battery test/);
    expect(run.state.agents.iphone_specs!.text).toMatch(/second attempt/);
    expect(run.state.conductor).toMatchObject({ phase: "answered", round: 2 });
  });

  it("fails an agent for a goal with 'fail', and the conductor retries it and its writer", async () => {
    const run = await runGoal("Show me a failing run");
    expect(run.events.some((e) => e.type === "agent.failed" && e.agentId === "x_sentiment")).toBe(true);
    expect(run.events.some((e) => e.type === "agent.skipped" && e.agentId === "guide_writer")).toBe(true);
    expect(attempts(run)).toEqual({
      iphone_specs: "succeeded/1",
      galaxy_specs: "succeeded/1",
      x_sentiment: "succeeded/2",
      spec_analyst: "succeeded/1",
      guide_writer: "succeeded/1",
    });
    expect(run.state).toMatchObject({ status: "succeeded", answerFrom: "writer" });
  });

  it("does not treat words that merely contain the letters as a failure request", async () => {
    const { plan } = await generatePlan(provider, "Write a phone guide for my family");
    expect(plan.agents.map((a) => a.id)).toContain("owner_sentiment");
  });
});
