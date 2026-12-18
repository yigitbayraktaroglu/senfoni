import { readFileSync } from "node:fs";
import type { Provider } from "./provider";

const FIXTURE_PLAN = readFileSync(new URL("../fixtures/phone-comparison.plan.json", import.meta.url), "utf8");

/** Returns the synthetic fixture plan for any goal, after a short delay like a real call. */
export function createFixtureProvider({ delayMs = 800 }: { delayMs?: number } = {}): Provider {
  return {
    mode: "fixture",
    async draftPlan(_messages, signal) {
      await sleep(delayMs, signal);
      return FIXTURE_PLAN;
    },
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}
