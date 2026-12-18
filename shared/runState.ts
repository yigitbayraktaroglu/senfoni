/**
 * Run state derived from run events. The backend snapshot and the frontend both build
 * their state with applyEvent, so a snapshot and a live stream can never disagree.
 * Pure and immutable: every call returns a new object, which suits React state.
 */
import type { ProviderMode, RunEvent, Source, ToolName } from "./schemas";

export type RunStatus = "pending" | "running" | "succeeded" | "failed";
export type AgentStatus = "waiting" | "running" | "succeeded" | "failed" | "skipped";

export interface SearchRecord {
  tool: ToolName;
  query: string;
  sources: Source[];
  at: number;
}

export interface AgentState {
  id: string;
  status: AgentStatus;
  startedAt?: number;
  endedAt?: number;
  searches: SearchRecord[];
  /** Streamed text so far; the full output once the agent succeeded. */
  text: string;
  sources: Source[];
  error?: { code: string; message: string };
  /** For skipped agents: why, and the failed agent that blocked them. */
  skipReason?: "dependency_failed" | "run_timeout";
  blockedBy?: string;
}

export interface RunState {
  runId: string;
  status: RunStatus;
  mode?: ProviderMode;
  startedAt?: number;
  endedAt?: number;
  /** seq of the last applied event; -1 before any. */
  lastSeq: number;
  agentIds: string[];
  agents: Record<string, AgentState>;
  reportBytes?: number;
  error?: { code: string; message: string };
}

export function initialRunState(runId: string, agentIds: string[]): RunState {
  const agents: Record<string, AgentState> = {};
  for (const id of agentIds) agents[id] = { id, status: "waiting", searches: [], text: "", sources: [] };
  return { runId, status: "pending", lastSeq: -1, agentIds, agents };
}

/** Applies one event. Events at or below lastSeq are duplicates and are ignored. */
export function applyEvent(state: RunState, event: RunEvent): RunState {
  if (event.seq <= state.lastSeq) return state;
  const next: RunState = { ...state, lastSeq: event.seq };
  const agent = (id: string, change: (a: AgentState) => Partial<AgentState>): RunState => {
    const current = next.agents[id];
    if (!current) return next; // unknown agent: keep seq, ignore the rest
    return { ...next, agents: { ...next.agents, [id]: { ...current, ...change(current) } } };
  };

  switch (event.type) {
    case "run.started":
      return { ...next, status: "running", mode: event.mode, startedAt: event.at };
    case "agent.started":
      return agent(event.agentId, () => ({ status: "running", startedAt: event.at }));
    case "agent.searched":
      return agent(event.agentId, (a) => ({
        searches: [...a.searches, { tool: event.tool, query: event.query, sources: event.sources, at: event.at }],
      }));
    case "agent.delta":
      return agent(event.agentId, (a) => ({ text: a.text + event.text }));
    case "agent.succeeded":
      return agent(event.agentId, () => ({ status: "succeeded", endedAt: event.at, text: event.output, sources: event.sources }));
    case "agent.failed":
      return agent(event.agentId, () => ({ status: "failed", endedAt: event.at, error: event.error }));
    case "agent.skipped":
      return agent(event.agentId, () => ({ status: "skipped", endedAt: event.at, skipReason: event.reason, blockedBy: event.blockedBy }));
    case "report.created":
      return { ...next, reportBytes: event.bytes };
    case "run.succeeded":
      return { ...next, status: "succeeded", endedAt: event.at };
    case "run.failed":
      return { ...next, status: "failed", endedAt: event.at, error: event.error };
  }
}

export function isTerminal(status: RunStatus): boolean {
  return status === "succeeded" || status === "failed";
}
