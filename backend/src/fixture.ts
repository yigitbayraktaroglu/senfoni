/**
 * Fixture provider: synthetic plans and agent outputs with realistic timing, through the
 * same planner, scheduler and event path as Grok. Used for offline work and as a demo
 * fallback. A goal containing "fail" returns a plan where one agent fails.
 */
import { readFileSync } from "node:fs";
import type { Source, ToolName } from "../../shared/schemas";
import { ProviderError, type ChatMessage, type Provider } from "./provider";

const read = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

const PLAN = read("phone-comparison.plan.json");
const FAILURE_PLAN = read("phone-comparison-fail.plan.json");

interface AgentScript {
  ms: number;
  searches: Array<{ tool: ToolName; query: string; sources: Source[] }>;
  output?: string;
  sources?: Source[];
  fail?: string;
}
const SCRIPTS: Record<string, AgentScript> = JSON.parse(read("phone-comparison.work.json")).agents;

export interface FixtureOptions {
  /** Delay of a plan call in ms. */
  delayMs?: number;
  /** Multiplies every agent's duration; tests use a small value. */
  speed?: number;
}

export function createFixtureProvider({ delayMs = 800, speed = 1 }: FixtureOptions = {}): Provider {
  return {
    mode: "fixture",

    async draftPlan(messages, signal) {
      await sleep(delayMs, signal);
      return wantsFailure(messages) ? FAILURE_PLAN : PLAN;
    },

    async work({ agent }, signal, emit) {
      const script = SCRIPTS[agent.id] ?? genericScript(agent.name);
      const total = script.ms * speed;

      // Searches during the first 40% of the time, then the text streams in chunks.
      for (const search of script.searches) {
        await sleep((total * 0.4) / Math.max(1, script.searches.length), signal);
        emit.searched(search.tool, search.query, search.sources);
      }
      if (script.fail) {
        await sleep(total * 0.2, signal);
        throw new ProviderError(script.fail);
      }
      const output = script.output ?? "";
      const chunks = output.match(/[\s\S]{1,40}/g) ?? [];
      for (const chunk of chunks) {
        await sleep((total * 0.6) / chunks.length, signal);
        emit.delta(chunk);
      }
      return { output, sources: script.sources ?? [] };
    },
  };
}

function wantsFailure(messages: ChatMessage[]): boolean {
  const goal = messages.find((m) => m.role === "user")?.content ?? "";
  return /\bfail/i.test(goal);
}

function genericScript(name: string): AgentScript {
  return { ms: 1500, searches: [], output: `${name} finished (synthetic demo data).`, sources: [] };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}
