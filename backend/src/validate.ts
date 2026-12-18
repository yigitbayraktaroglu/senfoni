/**
 * Checks a planner draft against the plan rules and returns either the plan with its
 * execution order and depths, or a list of readable errors that the planner can send
 * back to the model for correction.
 */
import { operationError } from "./olostep";
import { OLOSTEP_PLAN_LIMIT, PLAN_LIMITS, PlanSchema, type Plan, type ValidatedPlan } from "../../shared/schemas";

export type ValidationResult = ({ ok: true } & ValidatedPlan) | { ok: false; errors: string[] };

export function validatePlan(raw: unknown, olostepEnabled = false): ValidationResult {
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`);
    return { ok: false, errors };
  }
  const plan = parsed.data;

  const fieldErrors = checkFields(plan);
  if (!olostepEnabled && plan.agents.some((a) => a.operation)) {
    fieldErrors.push("Olostep tools are unavailable. Use web_search or x_search instead.");
  }
  const operations = plan.agents.filter((a) => a.operation).length;
  if (operations > OLOSTEP_PLAN_LIMIT) {
    fieldErrors.push(`The plan has ${operations} Olostep operations; use at most ${OLOSTEP_PLAN_LIMIT}. Cover the remaining subjects with Grok web_search researchers.`);
  }
  if (fieldErrors.length) return { ok: false, errors: fieldErrors };

  const graph = checkGraph(plan);
  if (!graph.ok) return graph;
  return { ok: true, plan, order: graph.order, depths: graph.depths };
}

/** Counts, IDs, text lengths, references and tool lists. */
function checkFields(plan: Plan): string[] {
  const errors: string[] = [];
  const { agents } = plan;
  const L = PLAN_LIMITS;

  if (agents.length < L.minAgents || agents.length > L.maxAgents) {
    errors.push(`The plan has ${agents.length} agents; it needs ${L.minAgents} to ${L.maxAgents}.`);
  }
  if (!plan.name.trim()) errors.push("The plan needs a name.");

  const ids = new Set<string>();
  for (const a of agents) {
    if (!L.idPattern.test(a.id)) {
      errors.push(`Agent id "${a.id}" must be lowercase snake_case, start with a letter and be at most 32 characters.`);
    }
    if (ids.has(a.id)) errors.push(`Agent id "${a.id}" is used more than once.`);
    ids.add(a.id);
  }

  for (const a of agents) {
    const who = `Agent "${a.id}"`;
    if (!a.name.trim() || a.name.length > L.maxNameLength) errors.push(`${who} needs a name of 1-${L.maxNameLength} characters.`);
    if (!a.task.trim() || a.task.length > L.maxTaskLength) errors.push(`${who} needs a task of 1-${L.maxTaskLength} characters.`);
    if (!a.expectedOutput.trim() || a.expectedOutput.length > L.maxExpectedOutputLength) {
      errors.push(`${who} needs an expectedOutput of 1-${L.maxExpectedOutputLength} characters.`);
    }
    if (a.role === "researcher" && !a.operation && !a.tools.length && !a.dependsOn.length) {
      errors.push(`${who} has no tools, operation or inputs. Give it web_search, x_search or an Olostep operation.`);
    }
    if (a.operation) {
      if (a.role !== "researcher" || a.tools.length) errors.push(`${who} must be a researcher with tools=[] for a direct operation.`);
      if (a.operation.name !== "olostep_search" && a.dependsOn.length && (a.dependsOn.length !== 1 ||
          agents.find((d) => d.id === a.dependsOn[0])?.operation?.name !== "olostep_search")) {
        errors.push(`${who} can only take URLs from one Olostep Search dependency.`);
      }
      const problem = operationError(a.operation, a.dependsOn.length > 0);
      if (problem) errors.push(`${who}: ${problem}`);
    }
    if (new Set(a.tools).size !== a.tools.length) errors.push(`${who} lists a tool more than once.`);
    if (new Set(a.dependsOn).size !== a.dependsOn.length) errors.push(`${who} lists a dependency more than once.`);
    for (const dep of a.dependsOn) {
      if (dep === a.id) errors.push(`${who} depends on itself.`);
      else if (!ids.has(dep)) errors.push(`${who} depends on unknown agent "${dep}".`);
    }
  }

  const writers = agents.filter((a) => a.role === "writer").map((a) => a.id);
  if (plan.answerForm === "report" && writers.length !== 1) {
    errors.push(`A report plan needs exactly one agent with role writer; it has ${writers.length}.`);
  }
  if (plan.answerForm === "answer" && writers.length) {
    errors.push(`An answer plan has no writer agent; the conductor answers itself. Remove or change: ${writers.join(", ")}.`);
  }
  return errors;
}

/** Cycle check with Kahn's algorithm, depths, and in a report plan the rule that everything feeds the writer. */
function checkGraph(plan: Plan): { ok: true; order: string[]; depths: Record<string, number> } | { ok: false; errors: string[] } {
  const byId = new Map(plan.agents.map((a) => [a.id, a]));
  const dependents = new Map<string, string[]>(plan.agents.map((a) => [a.id, []]));
  const remaining = new Map<string, number>();
  for (const a of plan.agents) {
    remaining.set(a.id, a.dependsOn.length);
    for (const dep of a.dependsOn) dependents.get(dep)!.push(a.id);
  }

  // Kahn's algorithm, keeping plan order among ready agents so the result is stable.
  const order: string[] = [];
  const ready = plan.agents.filter((a) => a.dependsOn.length === 0).map((a) => a.id);
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of dependents.get(id)!) {
      const left = remaining.get(next)! - 1;
      remaining.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  if (order.length < plan.agents.length) {
    const stuck = plan.agents.filter((a) => !order.includes(a.id)).map((a) => a.id);
    return { ok: false, errors: [`The dependencies form a cycle, so these agents can never start: ${stuck.join(", ")}.`] };
  }

  const depths: Record<string, number> = {};
  for (const id of order) {
    const deps = byId.get(id)!.dependsOn;
    depths[id] = deps.length ? 1 + Math.max(...deps.map((d) => depths[d]!)) : 0;
  }

  const errors: string[] = [];
  const writer = plan.answerForm === "report" ? plan.agents.find((a) => a.role === "writer") : undefined;
  if (writer) {
    if (dependents.get(writer.id)!.length) {
      errors.push(`The writer "${writer.id}" must not have dependents, but ${dependents.get(writer.id)!.join(", ")} depend on it.`);
    }
    // Every other agent must feed the writer, directly or through others.
    const feedsWriter = new Set<string>();
    const stack = [...writer.dependsOn];
    while (stack.length) {
      const id = stack.pop()!;
      if (feedsWriter.has(id)) continue;
      feedsWriter.add(id);
      stack.push(...byId.get(id)!.dependsOn);
    }
    const unused = plan.agents.filter((a) => a !== writer && !feedsWriter.has(a.id)).map((a) => a.id);
    if (unused.length) {
      errors.push(`These agents do not feed the writer "${writer.id}": ${unused.join(", ")}. Add them to its dependencies or remove them.`);
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, order, depths };
}
