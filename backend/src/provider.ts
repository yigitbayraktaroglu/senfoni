import type { ProviderMode } from "../../shared/schemas";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * The model behind Senfoni. The Grok and fixture providers share this interface, so
 * the planner, validator and scheduler run the same code in both modes.
 */
export interface Provider {
  mode: ProviderMode;
  /** Returns the model's raw JSON text for a plan. Validation happens in the planner. */
  draftPlan(messages: ChatMessage[], signal: AbortSignal): Promise<string>;
}

/** A provider call failed for a reason other than our own abort. Message is safe to show. */
export class ProviderError extends Error {
  override name = "ProviderError";
}
