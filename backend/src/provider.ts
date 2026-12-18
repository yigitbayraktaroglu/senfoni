import type { Agent, Plan, ProviderMode, SendBackNote, Source, ToolName } from "../../shared/schemas";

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
  /** A direct executor, independent of model work. Omit when unavailable. */
  olostep?: import("./olostep").OlostepExecutor;
  /** Returns the model's raw JSON text for a plan. Validation happens in the planner. */
  draftPlan(messages: ChatMessage[], signal: AbortSignal): Promise<string>;
  /** Runs one agent. Reports searches and streamed text through emit as they happen. */
  work(req: WorkRequest, signal: AbortSignal, emit: WorkEmit): Promise<WorkResult>;
  /**
   * The conductor's closing turn: it writes the answer (streamed through emit), delivers
   * the writer's report, or sends agents back. Tools are offered only when allowed.
   */
  close(req: CloseRequest, signal: AbortSignal, emit: CloseEmit): Promise<CloseResult>;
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
  /** The report plan's writer: writes for the user, with a larger output limit. */
  isWriter: boolean;
  /** 1 on the first run; higher when the agent runs again. */
  attempt: number;
  /** Set when the conductor sent this agent back. */
  retry?: { note: string; previousOutput?: string };
}

export interface CloseRequest {
  goal: string;
  plan: Plan;
  /** The whole conductor conversation, ending with the results message for this turn. */
  messages: ChatMessage[];
  round: number;
  /** send_back is offered: retries are left and the run has time. */
  canSendBack: boolean;
  /** deliver_report is offered: a report plan whose writer succeeded. */
  canDeliver: boolean;
}

export interface CloseEmit {
  /** Streamed answer text. */
  delta(text: string): void;
  /** Drops the text streamed so far, because a tool call followed it. */
  discard(): void;
}

export type CloseResult =
  | { kind: "answer"; text: string }
  | { kind: "deliver" }
  | { kind: "send_back"; notes: SendBackNote[] };

export interface WorkEmit {
  toolStarted?(tool: ToolName, query: string, callId: string): void;
  searched(tool: ToolName, query: string, sources: Source[], meta?: { callId?: string; issue?: string; rejected?: boolean }): void;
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
