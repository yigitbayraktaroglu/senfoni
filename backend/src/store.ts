/**
 * In-memory runs. Each run keeps an ordered event log and the state derived from it;
 * append() updates both together and then notifies SSE subscribers.
 */
import { randomUUID } from "node:crypto";
import { applyEvent, initialRunState, isTerminal, type RunState } from "../../shared/runState";
import type { Plan, ProviderMode, RunEvent } from "../../shared/schemas";

/** An event as the scheduler writes it; the store adds runId, seq and at. */
export type NewRunEvent = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "runId" | "seq" | "at"> : never) : never;

export const DELTA_FLUSH_MS = 150;
const KEEP_RUNS = 10;

export class RunActiveError extends Error {
  override name = "RunActiveError";
}

export class Run {
  readonly events: RunEvent[] = [];
  state: RunState;
  report?: string;
  private readonly subscribers = new Set<(event: RunEvent) => void>();
  private readonly pendingDeltas = new Map<string, string>();
  private flushTimer?: ReturnType<typeof setTimeout>;

  constructor(
    readonly id: string,
    readonly plan: Plan,
    readonly mode: ProviderMode,
    private readonly deltaFlushMs = DELTA_FLUSH_MS,
  ) {
    this.state = initialRunState(id, plan.agents.map((a) => a.id));
  }

  get finished(): boolean {
    return isTerminal(this.state.status);
  }

  append(event: NewRunEvent): RunEvent {
    if (event.type !== "agent.delta") this.flushDeltas();
    return this.write(event);
  }

  /** Buffers streamed text and writes at most one agent.delta per agent every deltaFlushMs. */
  delta(agentId: string, text: string): void {
    if (!text || this.finished) return;
    this.pendingDeltas.set(agentId, (this.pendingDeltas.get(agentId) ?? "") + text);
    this.flushTimer ??= setTimeout(() => this.flushDeltas(), this.deltaFlushMs);
  }

  /** Calls fn for every event after `afterSeq`, then for live events. Returns an unsubscribe function. */
  subscribe(fn: (event: RunEvent) => void, afterSeq = -1): () => void {
    for (const event of this.events) if (event.seq > afterSeq) fn(event);
    if (this.finished) return () => {};
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  private flushDeltas(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    for (const [agentId, text] of this.pendingDeltas) this.write({ type: "agent.delta", agentId, text });
    this.pendingDeltas.clear();
  }

  private write(event: NewRunEvent): RunEvent {
    if (this.finished) throw new Error(`Run ${this.id} already finished; refusing ${event.type}.`);
    const full = { ...event, runId: this.id, seq: this.events.length, at: Date.now() } as RunEvent;
    this.events.push(full);
    this.state = applyEvent(this.state, full);
    for (const fn of this.subscribers) fn(full);
    if (this.finished) this.subscribers.clear();
    return full;
  }
}

export class RunStore {
  private readonly runs = new Map<string, Run>();

  constructor(private readonly deltaFlushMs = DELTA_FLUSH_MS) {}

  /** Creates a run. Only one run may be active at a time. */
  create(plan: Plan, mode: ProviderMode): Run {
    const active = [...this.runs.values()].find((r) => !r.finished);
    if (active) throw new RunActiveError(`Run ${active.id} is still running.`);
    const run = new Run(randomUUID(), plan, mode, this.deltaFlushMs);
    this.runs.set(run.id, run);
    for (const id of [...this.runs.keys()].slice(0, Math.max(0, this.runs.size - KEEP_RUNS))) this.runs.delete(id);
    return run;
  }

  get(id: string): Run | undefined {
    return this.runs.get(id);
  }
}
