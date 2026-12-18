/**
 * Run state derived from run events. The backend snapshot and the frontend both build
 * their state with applyEvent, so a snapshot and a live stream can never disagree.
 * Pure and immutable: every call returns a new object, which suits React state.
 */
import { isOlostepTool, OLOSTEP_LIMIT } from "./schemas";
import type { ProviderMode, RunEvent, SendBackNote, Source, ToolName } from "./schemas";

export type RunStatus = "pending" | "running" | "succeeded" | "failed";
export type AgentStatus = "waiting" | "running" | "succeeded" | "failed" | "skipped";

export interface SearchRecord {
  duration?: number;
  issue?: string;
  rejected?: boolean;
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
  activeTools: { callId: string; tool: ToolName; query: string; at: number }[];
  searches: SearchRecord[];
  /** Streamed text so far; the full output once the agent succeeded. */
  text: string;
  sources: Source[];
  error?: { code: string; message: string };
  /** For skipped agents: why, and the failed agent that blocked them. */
  skipReason?: "dependency_failed" | "run_timeout";
  blockedBy?: string;
  /** 0 before the first start, then 1, 2, ... */
  attempt: number;
  /** The conductor's note when it sent this agent back. */
  note?: string;
}

export type ConductorPhase = "waiting" | "closing" | "sentBack" | "answered" | "delivered";

export interface ConductorState {
  phase: ConductorPhase;
  /** The current or last closing turn; 0 before the first. */
  round: number;
  notes: Array<SendBackNote & { round: number }>;
}

export interface RunState {
  runId: string;
  status: RunStatus;
  mode?: ProviderMode;
  startedAt?: number;
  endedAt?: number;
  /** seq of the last applied event; -1 before any. */
  lastSeq: number;
  toolCounts: { grok: number; olostep: number; limit: number };
  agentIds: string[];
  agents: Record<string, AgentState>;
  conductor: ConductorState;
  /** The conductor's streamed answer. Empty when it delivered the writer's report. */
  answer: string;
  answerFrom?: "conductor" | "writer";
  /** Size of the downloadable result; set once it exists. */
  reportBytes?: number;
  error?: { code: string; message: string };
}

export function initialRunState(runId: string, agentIds: string[]): RunState {
  const agents: Record<string, AgentState> = {};
  for (const id of agentIds) agents[id] = { id, status: "waiting", activeTools: [], searches: [], text: "", sources: [], attempt: 0 };
  return {
    runId,
    status: "pending",
    lastSeq: -1,
    toolCounts: { grok: 0, olostep: 0, limit: OLOSTEP_LIMIT },
    agentIds,
    agents,
    conductor: { phase: "waiting", round: 0, notes: [] },
    answer: "",
  };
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

  // Count dispatches across attempts. Native searches may only provide a completion.
  if ((event.type === "agent.toolStarted" || event.type === "agent.searched") && state.agents[event.agentId]) {
    const started = state.agents[event.agentId]!.activeTools.some((t) => t.callId === event.callId);
    if (!started && (event.type === "agent.toolStarted" || !event.rejected)) {
      const key = isOlostepTool(event.tool) ? "olostep" : "grok";
      next.toolCounts = { ...state.toolCounts, [key]: state.toolCounts[key] + 1 };
    }
  }
  switch (event.type) {
    case "run.started":
      return { ...next, status: "running", toolCounts: { ...next.toolCounts, limit: event.olostepLimit ?? OLOSTEP_LIMIT }, mode: event.mode, startedAt: event.at };
    case "agent.started":
      return agent(event.agentId, () => ({ status: "running", startedAt: event.at, attempt: event.attempt }));
    case "agent.reset":
      return agent(event.agentId, () => ({
        status: "waiting",
        startedAt: undefined,
        endedAt: undefined,
        activeTools: [],
        searches: [],
        text: "",
        sources: [],
        error: undefined,
        skipReason: undefined,
        blockedBy: undefined,
        note: event.note,
      }));
    case "agent.toolStarted":
      return agent(event.agentId, (a) => ({
        activeTools: [...a.activeTools, { callId: event.callId, tool: event.tool, query: event.query, at: event.at }],
      }));
    case "agent.searched":
      return agent(event.agentId, (a) => {
        const start = a.activeTools.find((t) => t.callId === event.callId);
        return {
          activeTools: a.activeTools.filter((t) => t !== start),
          searches: [...a.searches, {
            tool: event.tool, query: event.query, sources: event.sources, at: event.at,
            duration: start ? Math.max(0, event.at - start.at) : undefined,
            issue: event.issue, rejected: event.rejected,
          }],
        };
      });
    case "agent.delta":
      return agent(event.agentId, (a) => ({ text: a.text + event.text }));
    case "agent.succeeded":
      return agent(event.agentId, () => ({ status: "succeeded", activeTools: [], endedAt: event.at, text: event.output, sources: event.sources }));
    case "agent.failed":
      return agent(event.agentId, (a) => ({
        status: "failed", activeTools: [], endedAt: event.at, error: event.error,
        searches: [...a.searches, ...a.activeTools.map((call) => ({
          tool: call.tool, query: call.query, sources: [], at: event.at,
          duration: Math.max(0, event.at - call.at), issue: event.error.message,
        }))],
      }));
    case "agent.skipped":
      return agent(event.agentId, () => ({ status: "skipped", endedAt: event.at, skipReason: event.reason, blockedBy: event.blockedBy }));
    case "conductor.closing":
      return { ...next, conductor: { ...next.conductor, phase: "closing", round: event.round } };
    case "conductor.sentBack":
      return {
        ...next,
        conductor: {
          ...next.conductor,
          phase: "sentBack",
          notes: [...next.conductor.notes, ...event.notes.map((n) => ({ ...n, round: event.round }))],
        },
      };
    case "answer.delta":
      return { ...next, answer: next.answer + event.text };
    case "answer.discarded":
      return { ...next, answer: "" };
    case "answer.created":
      return {
        ...next,
        reportBytes: event.bytes,
        answerFrom: event.from,
        conductor: { ...next.conductor, phase: event.from === "writer" ? "delivered" : "answered" },
      };
    case "run.succeeded":
      return { ...next, status: "succeeded", endedAt: event.at };
    case "run.failed":
      return { ...next, status: "failed", endedAt: event.at, error: event.error };
  }
}

export function isTerminal(status: RunStatus): boolean {
  return status === "succeeded" || status === "failed";
}
