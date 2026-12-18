/**
 * Fixture provider: synthetic plans, agent outputs and conductor turns with realistic
 * timing, through the same planner, scheduler and event path as Grok. Used for offline
 * work and as a demo fallback.
 *
 * Plans: a goal that asks for a document (guide, report, write-up) gets the report plan,
 * any other goal the answer plan. A goal containing "fail" gets the report plan with an
 * agent that fails on its first attempt.
 * Closing: the conductor answers or delivers at once, except that a goal containing
 * "retry" (or "fail") makes it send one agent back first.
 */
import { readFileSync } from "node:fs";
import type { Plan, SendBackNote, Source, ToolName } from "../../shared/schemas";
import { ProviderError, type ChatMessage, type Provider } from "./provider";

const read = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

const REPORT_PLAN = read("phone-comparison.plan.json");
const FAILURE_PLAN = read("phone-comparison-fail.plan.json");
const ANSWER_PLAN = read("phone-answer.plan.json");

interface AgentScript {
  ms: number;
  searches: Array<{ tool: ToolName; query: string; sources: Source[] }>;
  output?: string;
  sources?: Source[];
  fail?: string;
  /** What the agent does on attempt 2 or later; without it every attempt is the same. */
  retry?: AgentScript;
}
interface ConductorScript {
  ms: number;
  answer: string;
  sendBack: Record<"retry" | "fail", SendBackNote[]>;
}
const WORK = JSON.parse(read("phone-comparison.work.json"));
const SCRIPTS: Record<string, AgentScript> = WORK.agents;
const CONDUCTOR: ConductorScript = WORK.conductor;

// Four direct operations, then a Grok analyst and writer. All data stays local.
const iphone = SCRIPTS.iphone_specs!.sources!;
const galaxy = SCRIPTS.galaxy_specs!.sources!;
const demo: Plan = {
  name: "Olostep phone guide (fixture)", answerForm: "report",
  agents: [
    { id: "find_iphone", name: "iPhone lookup", role: "researcher", tools: [], dependsOn: [],
      task: "Find the iPhone spec sheet.", expectedOutput: "Source links",
      operation: { name: "olostep_search", query: "iPhone 17 Pro specifications", urls: [] } },
    { id: "galaxy_specs", name: "Galaxy specs", role: "researcher", tools: [], dependsOn: [],
      task: "Explore Galaxy specifications.", expectedOutput: "Galaxy pages",
      operation: { name: "olostep_crawl", query: "", urls: [galaxy[0]!.url] } },
    { id: "check_pages", name: "Phone reviews", role: "researcher", tools: [], dependsOn: [],
      task: "Read both phone reviews.", expectedOutput: "Two review excerpts",
      operation: { name: "olostep_batch", query: "", urls: [iphone[1]!.url, galaxy[1]!.url] } },
    { id: "iphone_specs", name: "iPhone specs", role: "researcher", tools: [], dependsOn: ["find_iphone"],
      task: "Read the first spec sheet.", expectedOutput: "iPhone page",
      operation: { name: "olostep_scrape", query: "", urls: [] } },
    { id: "spec_analyst", name: "Spec analyst", role: "analyst", tools: ["x_search"],
      dependsOn: ["iphone_specs", "galaxy_specs", "check_pages"],
      task: "Compare both phones and check owner feedback on X.", expectedOutput: "Comparison and owner feedback" },
    { id: "guide_writer", name: "Guide writer", role: "writer", tools: [], dependsOn: ["spec_analyst"],
      task: "Write a phone buying guide from the comparison.", expectedOutput: "Markdown guide" },
  ],
};

export interface FixtureOptions {
  /** Delay of a plan call in ms. */
  delayMs?: number;
  /** Multiplies every agent's and the conductor's duration; tests use a small value. */
  speed?: number;
}

export function createFixtureProvider({ delayMs = 800, speed = 1 }: FixtureOptions = {}): Provider {
  return {
    mode: "fixture",
    async olostep({ name, urls }, signal) {
      await sleep((name === "olostep_crawl" ? 2800 : 1600) * speed, signal);
      const pages = name === "olostep_search" ? iphone : name === "olostep_crawl" ? galaxy :
        [...iphone, ...galaxy].filter((s) => urls.includes(s.url));
      return { results: pages.map((s) => ({
        ...s, text: name === "olostep_search" ? s.title! : SCRIPTS[iphone.includes(s) ? "iphone_specs" : "galaxy_specs"]!.output!,
      })) };
    },

    async draftPlan(messages, signal) {
      await sleep(delayMs, signal);
      const goal = goalOf(messages);
      if (/\bfail/i.test(goal)) return FAILURE_PLAN;
      if (/\bolostep\b/i.test(goal)) return JSON.stringify(demo);
      return wantsDocument(goal) ? REPORT_PLAN : ANSWER_PLAN;
    },

    async work({ agent, attempt }, signal, emit) {
      const base = SCRIPTS[agent.id] ?? genericScript(agent.name);
      const script = attempt > 1 && base.retry ? base.retry : base;
      const total = script.ms * speed;
      const ownerFeedback = agent.id === "spec_analyst" && agent.tools.includes("x_search") ? SCRIPTS.owner_sentiment : undefined;
      const searches = ownerFeedback?.searches ?? script.searches;
      const recheck = ownerFeedback && attempt > 1
        ? "The two battery tests use different brightness settings. Treat the runtime gap as approximate (synthetic data)."
        : undefined;
      const output = [script.output, ownerFeedback?.output, recheck].filter(Boolean).join("\n\n");
      // Searches during the first 40% of the time, then the text streams in chunks.
      for (const [index, search] of searches.entries()) {
        const callId = String(index);
        emit.toolStarted?.(search.tool, search.query, callId);
        await sleep((total * 0.4) / Math.max(1, searches.length), signal);
        emit.searched(search.tool, search.query, search.sources, { callId, issue: script.fail });
      }
      if (script.fail) {
        await sleep(total * 0.2, signal);
        throw new ProviderError(script.fail);
      }
      await stream(output, total * 0.6, signal, emit.delta);
      return { output, sources: ownerFeedback?.sources ?? script.sources ?? [] };
    },

    async close({ goal, plan, canSendBack, canDeliver }, signal, emit) {
      const total = CONDUCTOR.ms * speed;
      if (canSendBack) {
        const key = /\bfail/i.test(goal) ? "fail" : /\bretry\b/i.test(goal) ? "retry" : null;
        const notes = key === "retry" && plan.agents.some((a) => a.operation)
          ? [{ agentId: "spec_analyst", note: "Compare the battery test conditions across both reviews and cite them." }]
          : key ? CONDUCTOR.sendBack[key].filter((n) => plan.agents.some((a) => a.id === n.agentId)) : [];
        if (notes.length) {
          await sleep(total * 0.5, signal);
          return { kind: "send_back", notes };
        }
      }
      if (canDeliver) {
        await sleep(total * 0.5, signal);
        return { kind: "deliver" };
      }
      const text =
        plan.answerForm === "answer"
          ? CONDUCTOR.answer
          : "# Phone buying guide\n\nThe writer did not finish, so the conductor wrote this short guide from the agents' results. (synthetic demo data)";
      await stream(text, total, signal, emit.delta);
      return { kind: "answer", text };
    },
  };
}

function goalOf(messages: ChatMessage[]): string {
  return messages.find((m) => m.role === "user")?.content ?? "";
}

function wantsDocument(goal: string): boolean {
  return /\b(guide|report|write-?up|document|article|brief)\b/i.test(goal);
}

function genericScript(name: string): AgentScript {
  return { ms: 1500, searches: [], output: `${name} finished (synthetic demo data).`, sources: [] };
}

async function stream(text: string, ms: number, signal: AbortSignal, emit: (chunk: string) => void): Promise<void> {
  const chunks = text.match(/[\s\S]{1,40}/g) ?? [];
  for (const chunk of chunks) {
    await sleep(ms / chunks.length, signal);
    emit(chunk);
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}
