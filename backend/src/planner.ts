/**
 * Goal → validated plan. One provider call, and if the draft is not valid JSON or breaks
 * a plan rule, up to two corrections with validation feedback. All attempts share one deadline.
 */
import type { ErrorCode, PlanResponse } from "../../shared/schemas";
import { plannerCorrectionMessage, plannerSystemPrompt, plannerUserMessage } from "./prompts";
import { ProviderError, type ChatMessage, type Provider } from "./provider";
import { validatePlan } from "./validate";

export const PLANNER_TIMEOUT_MS = 45_000;
const MAX_ATTEMPTS = 3;

export class PlanError extends Error {
  override name = "PlanError";
  constructor(
    readonly code: Extract<ErrorCode, "PLAN_INVALID" | "PLAN_TIMEOUT" | "PROVIDER_ERROR">,
    message: string,
  ) {
    super(message);
  }
}

export async function generatePlan(
  provider: Provider,
  goal: string,
  { timeoutMs = PLANNER_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<PlanResponse> {
  const signal = AbortSignal.timeout(timeoutMs);
  const messages: ChatMessage[] = [
    { role: "system", content: plannerSystemPrompt(new Date(), provider.olostep !== undefined) },
    { role: "user", content: plannerUserMessage(goal) },
  ];
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let draft: string;
    try {
      draft = await provider.draftPlan(messages, signal);
    } catch (err) {
      if (signal.aborted) throw new PlanError("PLAN_TIMEOUT", `The planner did not finish within ${timeoutMs / 1000} s.`);
      if (err instanceof ProviderError) throw new PlanError("PROVIDER_ERROR", err.message);
      throw err;
    }

    const result = validatePlan(parseJson(draft), provider.olostep !== undefined);
    if (result.ok) {
      const { ok: _ok, ...validated } = result;
      return { ...validated, mode: provider.mode, attempts: attempt };
    }

    lastErrors = result.errors;
    console.warn(`Plan attempt ${attempt}/${MAX_ATTEMPTS} invalid: ${lastErrors.join(" | ")}`);
    if (attempt === MAX_ATTEMPTS) break;
    messages.push({ role: "assistant", content: draft }, { role: "user", content: plannerCorrectionMessage(lastErrors) });
  }

  throw new PlanError("PLAN_INVALID", `No valid plan after ${MAX_ATTEMPTS} attempts. ${lastErrors.join(" ")}`);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { __invalid: "The response was not valid JSON." };
  }
}
