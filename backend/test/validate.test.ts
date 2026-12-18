import { describe, expect, it } from "vitest";
import type { Agent, Plan } from "../../shared/schemas";
import { validatePlan } from "../src/validate";

const agent = (id: string, dependsOn: string[] = [], extra: Partial<Agent> = {}): Agent => ({
  id,
  name: `Agent ${id}`,
  role: dependsOn.length ? "writer" : "researcher",
  task: `Do the ${id} work.`,
  expectedOutput: "A short summary",
  tools: [],
  dependsOn,
  ...extra,
});

const plan = (agents: Agent[], finalAgentId = agents.at(-1)!.id): Plan => ({ name: "Test plan", finalAgentId, agents });

function errorsOf(p: unknown): string {
  const r = validatePlan(p);
  if (r.ok) throw new Error("expected the plan to be rejected");
  return r.errors.join("\n");
}

describe("validatePlan", () => {
  it("accepts fan-out and join, with order and depths", () => {
    const r = validatePlan(
      plan([
        agent("apple", [], { tools: ["web_search"] }),
        agent("samsung", [], { tools: ["web_search", "x_search"] }),
        agent("analyst", ["apple", "samsung"]),
        agent("writer", ["analyst"]),
      ]),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order).toEqual(["apple", "samsung", "analyst", "writer"]);
    expect(r.depths).toEqual({ apple: 0, samsung: 0, analyst: 1, writer: 2 });
  });

  it("uses the longest chain for depth", () => {
    const r = validatePlan(plan([agent("a"), agent("b", ["a"]), agent("w", ["a", "b"])]));
    expect(r.ok && r.depths.w).toBe(2);
  });

  it("rejects a cycle and names the agents in it", () => {
    const msg = errorsOf(plan([agent("a", ["c"]), agent("b", ["a"]), agent("c", ["b"]), agent("w", ["c"])]));
    expect(msg).toMatch(/cycle, so these agents can never start: a, b, c, w/);
  });

  it("rejects an unknown dependency", () => {
    expect(errorsOf(plan([agent("a"), agent("w", ["a", "ghost"])]))).toMatch(/unknown agent "ghost"/);
  });

  it("rejects a self-dependency", () => {
    expect(errorsOf(plan([agent("a", ["a"]), agent("w", ["a"])]))).toMatch(/"a" depends on itself/);
  });

  it("rejects an agent that does not reach the final agent", () => {
    expect(errorsOf(plan([agent("a"), agent("stray"), agent("w", ["a"])]))).toMatch(/do not feed the final agent "w": stray/);
  });

  it("rejects a final agent that others depend on", () => {
    const msg = errorsOf(plan([agent("a"), agent("w", ["a"]), agent("after", ["w"])], "w"));
    expect(msg).toMatch(/"w" must not have dependents/);
  });

  it("rejects an unknown finalAgentId", () => {
    expect(errorsOf(plan([agent("a"), agent("w", ["a"])], "nobody"))).toMatch(/finalAgentId "nobody"/);
  });

  it("rejects too few and too many agents", () => {
    expect(errorsOf(plan([agent("solo")]))).toMatch(/1 agents; it needs 2 to 6/);
    const many = Array.from({ length: 7 }, (_, i) => agent(`r${i}`));
    expect(errorsOf(plan([...many, agent("w", many.map((a) => a.id))]))).toMatch(/8 agents/);
  });

  it("rejects bad and duplicate ids", () => {
    expect(errorsOf(plan([agent("Apple-Research"), agent("w", ["Apple-Research"])]))).toMatch(/snake_case/);
    expect(errorsOf(plan([agent("a"), agent("a"), agent("w", ["a"])]))).toMatch(/"a" is used more than once/);
  });

  it("rejects duplicate tools and dependencies", () => {
    const msg = errorsOf(plan([agent("a", [], { tools: ["web_search", "web_search"] }), agent("w", ["a", "a"])]));
    expect(msg).toMatch(/lists a tool more than once/);
    expect(msg).toMatch(/lists a dependency more than once/);
  });

  it("rejects tools and roles outside the catalog", () => {
    const bad = plan([agent("a"), agent("w", ["a"])]) as any;
    bad.agents[0].tools = ["code_interpreter"];
    bad.agents[1].role = "manager";
    const msg = errorsOf(bad);
    expect(msg).toMatch(/agents\.0\.tools\.0/);
    expect(msg).toMatch(/agents\.1\.role/);
  });

  it("rejects input that is not a plan", () => {
    expect(errorsOf(null)).toMatch(/plan:/);
    expect(errorsOf({ name: "x", agents: [] })).toMatch(/finalAgentId/);
  });

  it("rejects empty and overlong text", () => {
    const msg = errorsOf(plan([agent("a", [], { task: " " }), agent("w", ["a"], { name: "x".repeat(49) })]));
    expect(msg).toMatch(/"a" needs a task/);
    expect(msg).toMatch(/"w" needs a name/);
  });
});

describe("fixtures", () => {
  it("the phone comparison fixture plan is valid", async () => {
    const { default: fixture } = await import("../fixtures/phone-comparison.plan.json");
    const r = validatePlan(fixture);
    expect(r.ok ? r.depths : r.errors).toEqual({
      iphone_specs: 0, galaxy_specs: 0, owner_sentiment: 0, spec_analyst: 1, guide_writer: 2,
    });
  });
});
