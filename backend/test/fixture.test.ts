import { describe, expect, it } from "vitest";
import { createFixtureProvider } from "../src/fixture";
import { generatePlan } from "../src/planner";
import { executeRun } from "../src/scheduler";
import { RunStore } from "../src/store";

const provider = createFixtureProvider({ delayMs: 0, speed: 0.01 });

async function runGoal(goal: string) {
  const { plan } = await generatePlan(provider, goal);
  const run = new RunStore(5).create(plan, "fixture");
  await executeRun(run, provider, { writeReport: async (r) => r.state.agents[plan.finalAgentId]!.text });
  return run;
}

describe("fixture provider", () => {
  it("runs the phone plan to a report with searches and streamed text", async () => {
    const run = await runGoal("Compare two phones");
    expect(run.state.status).toBe("succeeded");
    expect(Object.values(run.state.agents).every((a) => a.status === "succeeded")).toBe(true);
    expect(run.state.agents.galaxy_specs!.searches).toHaveLength(2);
    expect(run.events.filter((e) => e.type === "agent.delta").length).toBeGreaterThan(5);
    expect(run.report).toMatch(/^# iPhone 17 Pro vs Galaxy S26 Ultra/);
    expect(run.report).toMatch(/synthetic demo data/);
  });

  it("returns the failure plan for a goal with 'fail' and shows failed and skipped agents", async () => {
    const run = await runGoal("Show me a failing run");
    const status = Object.fromEntries(Object.values(run.state.agents).map((a) => [a.id, a.status]));
    expect(status).toEqual({
      iphone_specs: "succeeded",
      galaxy_specs: "succeeded",
      x_sentiment: "failed",
      spec_analyst: "succeeded",
      guide_writer: "skipped",
    });
    expect(run.state.agents.x_sentiment!.error!.message).toMatch(/fixture failure/);
    expect(run.state.status).toBe("failed");
  });

  it("does not treat words that merely contain the letters as a failure request", async () => {
    const { plan } = await generatePlan(provider, "Compare phones for my family");
    expect(plan.agents.map((a) => a.id)).toContain("owner_sentiment");
  });
});
