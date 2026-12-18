/**
 * Builds the planner and worker prompts. The texts live in backend/prompts/: Markdown
 * templates with {{placeholders}}, and fragments.json for the short pieces picked per agent.
 */
import { readFileSync } from "node:fs";
import { OLOSTEP_PLAN_LIMIT, PLAN_LIMITS, type Plan, type Role, type Source } from "../../shared/schemas";
import type { ChatMessage, WorkInput, WorkRequest } from "./provider";

const read = (name: string) => readFileSync(new URL(`../prompts/${name}`, import.meta.url), "utf8");
/** Templates end with one newline in the file; the prompt does not. */
const template = (name: string) => read(name).replace(/\n$/, "");

const PLANNER_SYSTEM = template("planner-system.md");
const PLANNER_USER = template("planner-user.md");
const PLANNER_CORRECTION = template("planner-correction.md");
const WORKER_SYSTEM = template("worker-system.md");
const WORKER_USER = template("worker-user.md");
const WORKER_USER_NO_INPUTS = template("worker-user-no-inputs.md");
const WORKER_RETRY = template("worker-retry.md");
const CONDUCTOR_RESULTS = template("conductor-results.md");

interface Fragments {
  toolCatalog: string[];
  toolCatalogWithOlostep: string[];
  olostepCatalog: string[];
  roleHints: Record<Role, string>;
  workerTools: { withTools: string; noTools: string };
  workerLength: { writer: string; intermediate: string };
  closing: {
    introFirst: string;
    introAgain: string;
    answer: string;
    deliver: string;
    writeReport: string;
    sendBack: string;
    noSendBack: string;
  };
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

export function plannerSystemPrompt(now = new Date(), olostepEnabled = false): string {
  return render(PLANNER_SYSTEM, {
    today: today(now),
    minAgents: PLAN_LIMITS.minAgents,
    maxAgents: PLAN_LIMITS.maxAgents,
    tools: (olostepEnabled ? [...FRAGMENTS.olostepCatalog, ...FRAGMENTS.toolCatalogWithOlostep] : FRAGMENTS.toolCatalog)
      .map((t) => `- ${render(t, { olostepPlanLimit: OLOSTEP_PLAN_LIMIT })}`).join("\n"),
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

export function workerSystemPrompt({ agent, isWriter }: WorkRequest, now = new Date()): string {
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
    length: isWriter ? FRAGMENTS.workerLength.writer : FRAGMENTS.workerLength.intermediate,
  });
}

export function workerUserMessage({ agent, inputs, retry }: WorkRequest): string {
  const retryBlock = retry ? `${retryMessage(retry.note, retry.previousOutput)}\n\n` : "";
  if (!inputs.length) return render(WORKER_USER_NO_INPUTS, { retry: retryBlock, task: agent.task });
  const blocks = truncateInputs(inputs).map(
    (i) =>
      `<input from="${i.name}">\n${i.output}\n` +
      (i.sources.length ? `Sources:\n${i.sources.slice(0, MAX_SOURCES_PER_INPUT).map((s) => `- ${s.url}`).join("\n")}\n` : "") +
      `</input>`,
  );
  return render(WORKER_USER, { inputs: blocks.join("\n\n"), retry: retryBlock, task: agent.task });
}

function retryMessage(note: string, previousOutput?: string): string {
  const previous = previousOutput
    ? `\nYour previous answer:\n"""\n${clip(previousOutput, RETRY_PREVIOUS_CHARS)}\n"""\n`
    : "";
  return render(WORKER_RETRY, { note, previous });
}

// ---- Conductor ---------------------------------------------------------------

/** Total size of agent outputs shown to the conductor in one closing turn; the writer's report must fit. */
export const CLOSE_INPUT_BUDGET_CHARS = 40_000;
const RETRY_PREVIOUS_CHARS = 6_000;

/**
 * The conductor's conversation as it stands when the run starts: its rules, the goal and
 * the plan it made. Planning and the run are separate requests, so the run rebuilds it
 * from the goal and the plan it was given; closing turns are appended to it.
 */
export function conductorConversation(goal: string, plan: Plan, now = new Date(), olostepEnabled = false): ChatMessage[] {
  return [
    { role: "system", content: plannerSystemPrompt(now, olostepEnabled) },
    { role: "user", content: plannerUserMessage(goal) },
    { role: "assistant", content: JSON.stringify(plan) },
  ];
}

export interface ClosingAgentResult {
  id: string;
  name: string;
  status: "succeeded" | "failed" | "skipped";
  attempt: number;
  output?: string;
  sources: Source[];
  /** Failure message, or why it was skipped. */
  problem?: string;
}

export interface ClosingMessageOptions {
  round: number;
  answerForm: Plan["answerForm"];
  results: ClosingAgentResult[];
  canSendBack: boolean;
  canDeliver: boolean;
  maxSendBackAgents: number;
}

/** The user turn that hands the conductor the agents' results and says what it may do. */
export function closingMessage(o: ClosingMessageOptions): string {
  const C = FRAGMENTS.closing;
  const share = Math.floor(CLOSE_INPUT_BUDGET_CHARS / Math.max(1, o.results.length));
  const results = o.results.map((r) => {
    const head = `<result agent="${r.name}" id="${r.id}" status="${r.status}" attempt="${r.attempt}">`;
    const body =
      r.status === "succeeded"
        ? clip(r.output ?? "", share) +
          (r.sources.length ? `\nSources:\n${r.sources.slice(0, MAX_SOURCES_PER_INPUT).map((s) => `- ${s.url}`).join("\n")}` : "")
        : r.problem ?? r.status;
    return `${head}\n${body}\n</result>`;
  });
  const steps =
    o.answerForm === "answer" ? [C.answer] : o.canDeliver ? [C.deliver] : [C.writeReport];
  steps.push(o.canSendBack ? render(C.sendBack, { maxAgents: o.maxSendBackAgents }) : C.noSendBack);
  return render(CONDUCTOR_RESULTS, {
    intro: o.round === 1 ? C.introFirst : C.introAgain,
    results: results.join("\n\n"),
    instructions: steps.join("\n"),
  });
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[truncated]`;
}

/** Splits the budget evenly and cuts long outputs with a visible marker. */
export function truncateInputs(inputs: WorkInput[], budget = INPUT_BUDGET_CHARS): WorkInput[] {
  const share = Math.floor(budget / Math.max(1, inputs.length));
  return inputs.map((i) => (i.output.length <= share ? i : { ...i, output: `${i.output.slice(0, share)}\n[truncated]` }));
}
