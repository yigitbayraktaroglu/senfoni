import type { Agent, ProviderMode, Source, ToolName } from "../../shared/schemas";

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
  /** Runs one agent. Reports searches and streamed text through emit as they happen. */
  work(req: WorkRequest, signal: AbortSignal, emit: WorkEmit): Promise<WorkResult>;
}

export interface WorkInput {
  agentId: string;
  name: string;
  output: string;
  sources: Source[];
}

export interface WorkRequest {
  agent: Agent;
  /** Outputs of the agent's direct dependencies, in dependsOn order. */
  inputs: WorkInput[];
  isFinal: boolean;
}

export interface WorkEmit {
  searched(tool: ToolName, query: string, sources: Source[]): void;
  delta(text: string): void;
}

export interface WorkResult {
  output: string;
  sources: Source[];
}

/** A provider call failed for a reason other than our own abort. Message is safe to show. */
export class ProviderError extends Error {
  override name = "ProviderError";
}
