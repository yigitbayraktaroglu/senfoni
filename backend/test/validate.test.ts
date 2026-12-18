import { describe, expect, it } from "vitest";
import type { Agent, Plan } from "../../shared/schemas";
import { validatePlan } from "../src/validate";

const agent = (id: string, dependsOn: string[] = [], extra: Partial<Agent> = {}): Agent => ({
  id,
  name: `Agent ${id}`,
  role: id === "w" || id === "writer" ? "writer" : "researcher",
  task: `Do the ${id} work.`,
  expectedOutput: "A short summary",
  tools: id === "w" || id === "writer" ? [] : ["web_search"],
  dependsOn,
  ...extra,
});

const plan = (agents: Agent[], answerForm: Plan["answerForm"] = "report"): Plan => ({ name: "Test plan", answerForm, agents });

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

  it("rejects an agent that does not reach the writer in a report plan", () => {
    expect(errorsOf(plan([agent("a"), agent("stray"), agent("w", ["a"])]))).toMatch(/do not feed the writer "w": stray/);
  });

  it("rejects a writer that others depend on", () => {
    const msg = errorsOf(plan([agent("a"), agent("w", ["a"]), agent("after", ["w"])]));
    expect(msg).toMatch(/"w" must not have dependents/);
  });

  it("needs exactly one writer in a report plan", () => {
    expect(errorsOf(plan([agent("a"), agent("b", ["a"])]))).toMatch(/exactly one agent with role writer; it has 0/);
    expect(errorsOf(plan([agent("a"), agent("w", ["a"]), agent("writer", ["a"])]))).toMatch(/it has 2/);
  });

  it("accepts an answer plan with one agent or independent leaves, and no writer", () => {
    expect(validatePlan(plan([agent("solo")], "answer")).ok).toBe(true);
    const r = validatePlan(plan([agent("a"), agent("b"), agent("c", ["a"])], "answer"));
    expect(r.ok && r.depths).toEqual({ a: 0, b: 0, c: 1 });
  });

  it("rejects a writer in an answer plan", () => {
    expect(errorsOf(plan([agent("a"), agent("w", ["a"])], "answer"))).toMatch(/answer plan has no writer.*: w/);
  });

  it("rejects too few and too many agents", () => {
    expect(errorsOf(plan([], "answer"))).toMatch(/0 agents; it needs 1 to 6/);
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
    expect(errorsOf({ name: "x", agents: [] })).toMatch(/answerForm/);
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

  it("the failure and answer fixture plans are valid", async () => {
    for (const name of ["phone-comparison-fail", "phone-answer"]) {
      const { default: fixture } = await import(`../fixtures/${name}.plan.json`);
      const r = validatePlan(fixture);
      expect(r.ok ? true : r.errors).toBe(true);
    }
  });

  it("rejects a researcher with nothing to work from and a one-word Olostep query", () => {
    const idle = validatePlan(plan([agent("a", [], { tools: [] })], "answer"));
    expect(idle.ok ? [] : idle.errors.join(" ")).toMatch(/"a" has no tools, operation or inputs/);
    const search = validatePlan(plan([agent("a", [], { tools: [], operation: { name: "olostep_search", query: "b", urls: [] } })], "answer"), true);
    expect(search.ok ? [] : search.errors.join(" ")).toMatch(/at least two words/);
  });

  it("keeps part of the Olostep budget for revisions", () => {
    const search = (id: string) => agent(id, [], { tools: [], operation: { name: "olostep_search", query: `phone ${id} camera`, urls: [] } });
    expect(validatePlan(plan(["a", "b", "c", "d"].map(search), "answer"), true).ok).toBe(true);
    const r = validatePlan(plan(["a", "b", "c", "d", "e"].map(search), "answer"), true);
    expect(r.ok ? [] : r.errors.join(" ")).toMatch(/5 Olostep operations; use at most 4/);
  });
});
