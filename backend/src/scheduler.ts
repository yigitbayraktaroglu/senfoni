/**
 * Runs a validated plan. First the agents: every agent whose dependencies succeeded
 * starts, at most maxParallel at a time, with its direct dependencies' outputs. Then the
 * conductor's closing turn, in its own conversation: it answers, delivers the writer's
 * report, or sends agents back. Sent-back agents and everything downstream of them run
 * again, and the conductor closes again. Every step goes to the run's event log, and
 * every run ends with exactly one terminal event.
 */
import { OLOSTEP_LIMIT } from "../../shared/schemas";
import type { Agent, SendBackNote } from "../../shared/schemas";
import { executeDirect, isJob } from "./olostep";
import { closingMessage, conductorConversation, type ClosingAgentResult } from "./prompts";
import { ProviderError, type ChatMessage, type CloseRequest, type CloseResult, type Provider, type WorkEmit, type WorkResult } from "./provider";
import type { Run } from "./store";

/** What the user gets: the conductor's answer, or the writer's report it delivered. */
export interface RunResult {
  text: string;
  from: "conductor" | "writer";
}

export interface SchedulerOptions {
  maxParallel?: number;
  agentTimeoutMs?: number;
  jobAgentTimeoutMs?: number;
  maxOlostepCalls?: number;
  /** Limit for the agents' work over all rounds. Each conductor turn has closeTimeoutMs. */
  runTimeoutMs?: number;
  closeTimeoutMs?: number;
  /** How many times the conductor may send agents back; 0 turns it off. */
  maxSendBackRounds?: number;
  maxSendBackAgents?: number;
  /** Builds and stores the downloadable result. */
  writeReport: (run: Run, result: RunResult, outputs: ReadonlyMap<string, WorkResult>) => Promise<string>;
}

export const SCHEDULER_DEFAULTS = {
  maxParallel: 3,
  maxOlostepCalls: OLOSTEP_LIMIT,
  jobAgentTimeoutMs: 120_000,
  agentTimeoutMs: 45_000,
  runTimeoutMs: 240_000,
  closeTimeoutMs: 60_000,
  maxSendBackRounds: 1,
  maxSendBackAgents: 2,
};

/** Why a signal was aborted. */
class Timeout extends Error {
  constructor(readonly code: "AGENT_TIMEOUT" | "RUN_TIMEOUT" | "CONDUCTOR_TIMEOUT", message: string) {
    super(message);
  }
}

/** A run failure with a code and a message that is safe to show. */
class RunFailure extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function executeRun(run: Run, provider: Provider, options: SchedulerOptions): Promise<void> {
  const o = { ...SCHEDULER_DEFAULTS, ...options };
  const { plan } = run;
  let remaining = o.maxOlostepCalls;
  const reserveOlostepCall = () => {
    if (remaining <= 0) return false;
    remaining--;
    return true;
  };
  const byId = new Map(plan.agents.map((a) => [a.id, a]));
  const writer = plan.answerForm === "report" ? plan.agents.find((a) => a.role === "writer") : undefined;
  const outputs = new Map<string, WorkResult>();
  const attempts = new Map<string, number>();
  const runAbort = new AbortController();
  let timedOut = false;

  run.append({ type: "run.started", olostepLimit: o.maxOlostepCalls, mode: run.mode, agentIds: plan.agents.map((a) => a.id) });
  const runTimer = setTimeout(() => {
    timedOut = true;
    runAbort.abort(new Timeout("RUN_TIMEOUT", `The agents did not finish within ${o.runTimeoutMs / 1000} s.`));
  }, o.runTimeoutMs);

  try {
    await runAgents(new Set(plan.agents.map((a) => a.id)), new Map());

    const conversation = conductorConversation(run.goal, plan, new Date(), provider.olostep !== undefined);
    let ranAgain: Set<string> | null = null;
    for (let round = 1; ; round++) {
      const canSendBack = !timedOut && round <= o.maxSendBackRounds;
      const result = await closingTurn(conversation, round, canSendBack, ranAgain);
      if (result.kind !== "send_back") {
        await finish(result.kind === "deliver" ? { text: outputs.get(writer!.id)!.output, from: "writer" } : { text: result.text, from: "conductor" });
        return;
      }
      const notes = result.notes;
      run.append({ type: "conductor.sentBack", round, notes });
      ranAgain = withDownstream(notes.map((n) => n.agentId));
      const noteOf = new Map(notes.map((n) => [n.agentId, n.note]));
      const retries = new Map<string, { note: string; previousOutput?: string }>();
      for (const id of ranAgain) {
        const note = noteOf.get(id);
        if (note) retries.set(id, { note, previousOutput: outputs.get(id)?.output });
        outputs.delete(id);
        run.append({ type: "agent.reset", agentId: id, ...(note ? { note } : {}) });
      }
      await runAgents(ranAgain, retries);
    }
  } catch (err) {
    const error =
      err instanceof RunFailure ? { code: err.code, message: err.message } : { code: "INTERNAL", message: "The run failed unexpectedly." };
    if (!(err instanceof RunFailure)) console.error(`Run ${run.id} failed:`, err);
    run.append({ type: "run.failed", error });
  } finally {
    clearTimeout(runTimer);
  }

  // ---- Agents ----------------------------------------------------------------

  /** Runs the given agents in dependency order. Agents outside the set keep their results. */
  function runAgents(ids: Set<string>, retries: Map<string, { note: string; previousOutput?: string }>): Promise<void> {
    const pending = new Map(plan.agents.filter((a) => ids.has(a.id)).map((a) => [a.id, a]));
    const running = new Set<string>();

    return new Promise<void>((resolve) => {
      const isReady = (a: Agent) => a.dependsOn.every((d) => outputs.has(d));
      // A dependency outside this round that has no output failed or was skipped earlier.
      const blockerOf = (a: Agent) => a.dependsOn.find((d) => !ids.has(d) && !outputs.has(d));

      const onTimeout = () => {
        for (const id of pending.keys()) run.append({ type: "agent.skipped", agentId: id, reason: "run_timeout" });
        pending.clear();
        maybeDone();
      };
      if (timedOut) return onTimeout();
      runAbort.signal.addEventListener("abort", onTimeout, { once: true });

      for (const agent of [...pending.values()]) {
        const blocker = blockerOf(agent);
        if (blocker) skip(agent.id, blocker);
      }

      function pump() {
        for (const agent of pending.values()) {
          if (timedOut || running.size >= o.maxParallel) break;
          if (isReady(agent)) start(agent);
        }
        maybeDone();
      }

      function start(agent: Agent) {
        pending.delete(agent.id);
        running.add(agent.id);
        const attempt = (attempts.get(agent.id) ?? 0) + 1;
        attempts.set(agent.id, attempt);
        run.append({ type: "agent.started", agentId: agent.id, attempt });

        const abort = new AbortController();
        const asyncJob = agent.operation && isJob(agent.operation.name);
        const timeout = asyncJob ? options.agentTimeoutMs ?? o.jobAgentTimeoutMs : o.agentTimeoutMs;
        const timer = setTimeout(
          () => abort.abort(new Timeout("AGENT_TIMEOUT", `No answer within ${timeout / 1000} s.`)),
          timeout,
        );
        const onRunAbort = () => abort.abort(runAbort.signal.reason);
        runAbort.signal.addEventListener("abort", onRunAbort, { once: true });

        let done = false; // late events from a stopped agent are dropped
        const inputs = agent.dependsOn.map((d) => ({ agentId: d, name: byId.get(d)!.name, ...outputs.get(d)! }));
        const retry = retries.get(agent.id);

        // Race the provider against the abort so a provider that ignores its signal cannot stall the run.
        const aborted = new Promise<never>((_, reject) =>
          abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true }),
        );
        const emit: WorkEmit = {
          toolStarted: (tool, query, callId) => {
            if (!done) run.append({ type: "agent.toolStarted", agentId: agent.id, tool, query, callId });
          },
          searched: (tool, query, sources, meta) => {
            if (!done) run.append({ type: "agent.searched", agentId: agent.id, tool, query, sources, ...meta });
          },
          delta: (text) => {
            if (!done) run.delta(agent.id, text);
          },
        };
        const work = agent.operation
          ? executeDirect(agent.operation, inputs, provider.olostep, reserveOlostepCall, abort.signal, emit)
          : provider.work({ agent, inputs, isWriter: agent === writer, attempt, ...(retry ? { retry } : {}) }, abort.signal, emit);
        work.catch(() => {}); // a late rejection after the race is already handled
        Promise.race([work, aborted])
          .then((result) => {
            if (abort.signal.aborted) throw abort.signal.reason; // finished too late
            done = true;
            outputs.set(agent.id, result);
            run.append({ type: "agent.succeeded", agentId: agent.id, output: result.output, sources: result.sources });
          })
          .catch((err) => {
            done = true;
            run.append({ type: "agent.failed", agentId: agent.id, error: describeFailure(abort.signal, err) });
            skipDependentsOf(agent.id);
          })
          .finally(() => {
            clearTimeout(timer);
            runAbort.signal.removeEventListener("abort", onRunAbort);
            running.delete(agent.id);
            pump();
          });
      }

      function skip(id: string, blockedBy: string) {
        pending.delete(id);
        run.append({ type: "agent.skipped", agentId: id, reason: "dependency_failed", blockedBy });
        skipDependentsOf(id, blockedBy);
      }

      /** Skips every pending agent downstream of `id`; blockedBy names the agent that failed. */
      function skipDependentsOf(id: string, blockedBy = id) {
        for (const agent of [...pending.values()]) {
          if (pending.has(agent.id) && agent.dependsOn.includes(id)) skip(agent.id, blockedBy);
        }
      }

      let finished = false;
      function maybeDone() {
        if (finished || running.size > 0) return;
        if (!timedOut && [...pending.values()].some(isReady)) return;
        finished = true;
        runAbort.signal.removeEventListener("abort", onTimeout);
        resolve();
      }

      pump();
    });
  }

  /** The named agents and every agent that depends on them, directly or not. */
  function withDownstream(ids: string[]): Set<string> {
    const set = new Set(ids);
    let changed = true;
    while (changed) {
      changed = false;
      for (const a of plan.agents) {
        if (!set.has(a.id) && a.dependsOn.some((d) => set.has(d))) {
          set.add(a.id);
          changed = true;
        }
      }
    }
    return set;
  }

  // ---- Conductor -------------------------------------------------------------

  /**
   * One closing turn. A reply the scheduler cannot use (a bad tool call, an empty answer,
   * agents it may not send back) gets one more try without send_back.
   */
  async function closingTurn(
    conversation: ChatMessage[],
    round: number,
    canSendBack: boolean,
    ranAgain: Set<string> | null,
  ): Promise<CloseResult> {
    run.append({ type: "conductor.closing", round });
    const canDeliver = !!writer && outputs.has(writer.id);
    conversation.push({
      role: "user",
      content: closingMessage({
        round,
        answerForm: plan.answerForm,
        results: closingResults(ranAgain),
        canSendBack,
        canDeliver,
        maxSendBackAgents: o.maxSendBackAgents,
      }),
    });

    let problem: string;
    try {
      const result = await callClose({ goal: run.goal, plan, messages: conversation, round, canSendBack, canDeliver });
      problem = checkResult(result, canSendBack, canDeliver) ?? "";
      if (!problem) return record(conversation, result);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      problem = err.message;
    }

    console.warn(`Conductor round ${round} reply unusable: ${problem}`);
    conversation.push({
      role: "user",
      content: `Your last reply could not be used: ${problem} You cannot send agents back now. Give the result now.`,
    });
    const retry = await callClose({ goal: run.goal, plan, messages: conversation, round, canSendBack: false, canDeliver }).catch(
      (err) => {
        if (err instanceof ProviderError) throw new RunFailure("CONDUCTOR_FAILED", err.message);
        throw err;
      },
    );
    const second = checkResult(retry, false, canDeliver);
    if (second) throw new RunFailure("CONDUCTOR_FAILED", `The conductor could not give a result: ${second}`);
    return record(conversation, retry);
  }

  /** Returns why a result cannot be used, or null. Cleans send_back notes in place. */
  function checkResult(result: CloseResult, canSendBack: boolean, canDeliver: boolean): string | null {
    if (result.kind === "answer") return result.text.trim() ? null : "The answer was empty.";
    if (result.kind === "deliver") return canDeliver ? null : "There is no finished report to deliver.";
    if (!canSendBack) return "Agents cannot be sent back now.";
    result.notes = cleanNotes(result.notes);
    return result.notes.length ? null : "send_back named no known agent with a note.";
  }

  function cleanNotes(notes: SendBackNote[]): SendBackNote[] {
    const seen = new Set<string>();
    const clean: SendBackNote[] = [];
    for (const n of notes) {
      const note = n.note.trim();
      if (!byId.has(n.agentId) || !note || seen.has(n.agentId)) continue;
      seen.add(n.agentId);
      clean.push({ agentId: n.agentId, note });
    }
    return clean.slice(0, o.maxSendBackAgents);
  }

  /** Adds the conductor's reply to its conversation, so later turns see what it decided. */
  function record(conversation: ChatMessage[], result: CloseResult): CloseResult {
    const content =
      result.kind === "answer" ? result.text : result.kind === "deliver" ? "deliver_report()" : `send_back(${JSON.stringify(result.notes)})`;
    conversation.push({ role: "assistant", content });
    return result;
  }

  async function callClose(req: CloseRequest): Promise<CloseResult> {
    const abort = new AbortController();
    const timer = setTimeout(
      () => abort.abort(new Timeout("CONDUCTOR_TIMEOUT", `The conductor did not answer within ${o.closeTimeoutMs / 1000} s.`)),
      o.closeTimeoutMs,
    );
    const aborted = new Promise<never>((_, reject) =>
      abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true }),
    );
    let streamed = false;
    let stopped = false;
    const work = provider.close(req, abort.signal, {
      delta: (text) => {
        if (stopped) return;
        streamed = true;
        run.answerDelta(text);
      },
      discard: () => {
        if (stopped || !streamed) return;
        streamed = false;
        run.append({ type: "answer.discarded" });
      },
    });
    work.catch(() => {});
    try {
      const result = await Promise.race([work, aborted]);
      // Text streamed before a tool call or an unusable reply must not stay on screen.
      if (result.kind !== "answer" && streamed) run.append({ type: "answer.discarded" });
      return result;
    } catch (err) {
      if (streamed) run.append({ type: "answer.discarded" });
      if (abort.signal.reason instanceof Timeout) throw new RunFailure(abort.signal.reason.code, abort.signal.reason.message);
      throw err;
    } finally {
      stopped = true;
      clearTimeout(timer);
    }
  }

  /** The agents' results for a closing turn: everyone in round 1, then only those that ran again. */
  function closingResults(only: Set<string> | null): ClosingAgentResult[] {
    return plan.agents
      .filter((a) => !only || only.has(a.id))
      .map((a) => {
        const state = run.state.agents[a.id]!;
        const base = { id: a.id, name: a.name, attempt: Math.max(1, state.attempt), sources: [] as WorkResult["sources"] };
        const out = outputs.get(a.id);
        if (out) return { ...base, status: "succeeded" as const, output: out.output, sources: out.sources };
        if (state.status === "failed") return { ...base, status: "failed" as const, problem: `Failed: ${state.error?.message ?? "unknown error"}` };
        const blocker = state.blockedBy ? byId.get(state.blockedBy)?.name ?? state.blockedBy : null;
        const problem =
          state.skipReason === "run_timeout" ? "Skipped: the run ran out of time." : `Skipped because ${blocker ?? "a dependency"} failed.`;
        return { ...base, status: "skipped" as const, problem };
      });
  }

  async function finish(result: RunResult) {
    if (result.from === "conductor") {
      // The streamed text must end up equal to the answer, even if the provider did not stream all of it.
      run.flushDeltas();
      if (run.state.answer !== result.text) {
        if (run.state.answer) run.append({ type: "answer.discarded" });
        run.append({ type: "answer.delta", text: result.text });
      }
    }
    try {
      run.report = await o.writeReport(run, result, outputs);
    } catch (err) {
      console.error("Writing the result failed:", err);
      throw new RunFailure("REPORT_FAILED", "The result could not be saved.");
    }
    run.append({ type: "answer.created", from: result.from, bytes: new TextEncoder().encode(run.report).byteLength });
    run.append({ type: "run.succeeded" });
  }
}

function describeFailure(signal: AbortSignal, err: unknown): { code: string; message: string } {
  const reason = signal.aborted ? signal.reason : undefined;
  if (reason instanceof Timeout) return { code: reason.code, message: reason.message };
  if (err instanceof ProviderError) return { code: "PROVIDER_ERROR", message: err.message };
  console.error("Agent failed unexpectedly:", err);
  return { code: "AGENT_ERROR", message: "The agent failed unexpectedly." };
}
