/**
 * Builds the planner and worker prompts. The texts live in backend/prompts/: Markdown
 * templates with {{placeholders}}, and fragments.json for the short pieces picked per agent.
 */
import { readFileSync } from "node:fs";
import { PLAN_LIMITS, type Role } from "../../shared/schemas";
import type { WorkInput, WorkRequest } from "./provider";

const read = (name: string) => readFileSync(new URL(`../prompts/${name}`, import.meta.url), "utf8");
/** Templates end with one newline in the file; the prompt does not. */
const template = (name: string) => read(name).replace(/\n$/, "");

const PLANNER_SYSTEM = template("planner-system.md");
const PLANNER_USER = template("planner-user.md");
const PLANNER_CORRECTION = template("planner-correction.md");
const WORKER_SYSTEM = template("worker-system.md");
const WORKER_USER = template("worker-user.md");
const WORKER_USER_NO_INPUTS = template("worker-user-no-inputs.md");

interface Fragments {
  toolCatalog: string[];
  roleHints: Record<Role, string>;
  workerTools: { withTools: string; noTools: string };
  workerLength: { final: string; intermediate: string };
}
const FRAGMENTS: Fragments = JSON.parse(read("fragments.json"));

/** Fills {{key}} placeholders; a placeholder without a value is a bug, so it throws. */
export function render(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in values)) throw new Error(`Prompt placeholder {{${key}}} has no value.`);
    return String(values[key]);
  });
}

/** Today's date as YYYY-MM-DD, so agents know what "latest" means. */
export function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function plannerSystemPrompt(now = new Date()): string {
  return render(PLANNER_SYSTEM, {
    today: today(now),
    minAgents: PLAN_LIMITS.minAgents,
    maxAgents: PLAN_LIMITS.maxAgents,
    tools: FRAGMENTS.toolCatalog.map((t) => `- ${t}`).join("\n"),
  });
}

export function plannerUserMessage(goal: string): string {
  return render(PLANNER_USER, { goal });
}

export function plannerCorrectionMessage(errors: string[]): string {
  return render(PLANNER_CORRECTION, { errors: errors.map((e) => `- ${e}`).join("\n") });
}

// ---- Worker ------------------------------------------------------------------

/** Total size of upstream outputs passed to one agent. */
export const INPUT_BUDGET_CHARS = 24_000;
export const MAX_SEARCHES_PER_AGENT = 3;
const MAX_SOURCES_PER_INPUT = 10;

export function workerSystemPrompt({ agent, isFinal }: WorkRequest, now = new Date()): string {
  const tools = agent.tools.length
    ? render(FRAGMENTS.workerTools.withTools, { tools: agent.tools.join(" and "), maxSearches: MAX_SEARCHES_PER_AGENT })
    : FRAGMENTS.workerTools.noTools;
  return render(WORKER_SYSTEM, {
    name: agent.name,
    role: agent.role,
    today: today(now),
    task: agent.task,
    expectedOutput: agent.expectedOutput,
    roleHint: FRAGMENTS.roleHints[agent.role],
    tools,
    length: isFinal ? FRAGMENTS.workerLength.final : FRAGMENTS.workerLength.intermediate,
  });
}

export function workerUserMessage({ agent, inputs }: WorkRequest): string {
  if (!inputs.length) return render(WORKER_USER_NO_INPUTS, { task: agent.task });
  const blocks = truncateInputs(inputs).map(
    (i) =>
      `<input from="${i.name}">\n${i.output}\n` +
      (i.sources.length ? `Sources:\n${i.sources.slice(0, MAX_SOURCES_PER_INPUT).map((s) => `- ${s.url}`).join("\n")}\n` : "") +
      `</input>`,
  );
  return render(WORKER_USER, { inputs: blocks.join("\n\n"), task: agent.task });
}

/** Splits the budget evenly and cuts long outputs with a visible marker. */
export function truncateInputs(inputs: WorkInput[], budget = INPUT_BUDGET_CHARS): WorkInput[] {
  const share = Math.floor(budget / Math.max(1, inputs.length));
  return inputs.map((i) => (i.output.length <= share ? i : { ...i, output: `${i.output.slice(0, share)}\n[truncated]` }));
}
