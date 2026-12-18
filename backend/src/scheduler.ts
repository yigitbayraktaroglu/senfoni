/**
 * Runs a validated plan: starts every agent whose dependencies succeeded, at most
 * maxParallel at a time, passes each agent its direct dependencies' outputs and writes
 * every step to the run's event log. Ends with exactly one terminal event.
 */
import type { Agent } from "../../shared/schemas";
import { ProviderError, type Provider, type WorkResult } from "./provider";
import type { Run } from "./store";

export interface SchedulerOptions {
  maxParallel?: number;
  agentTimeoutMs?: number;
  runTimeoutMs?: number;
  /** Builds the Markdown report once the final agent succeeded. */
  writeReport: (run: Run, outputs: ReadonlyMap<string, WorkResult>) => Promise<string>;
}

export const SCHEDULER_DEFAULTS = { maxParallel: 3, agentTimeoutMs: 45_000, runTimeoutMs: 120_000 };

/** Why an agent's signal was aborted. */
class Timeout extends Error {
  constructor(readonly code: "AGENT_TIMEOUT" | "RUN_TIMEOUT", message: string) {
    super(message);
  }
}

export function executeRun(run: Run, provider: Provider, options: SchedulerOptions): Promise<void> {
  const { maxParallel, agentTimeoutMs, runTimeoutMs } = { ...SCHEDULER_DEFAULTS, ...options };
  const { plan } = run;
  const byId = new Map(plan.agents.map((a) => [a.id, a]));
  const pending = new Map(plan.agents.map((a) => [a.id, a])); // not started, not skipped
  const running = new Set<string>();
  const outputs = new Map<string, WorkResult>();
  const runAbort = new AbortController();
  let timedOut = false;

  return new Promise<void>((resolve) => {
    run.append({ type: "run.started", mode: run.mode, agentIds: plan.agents.map((a) => a.id) });

    const runTimer = setTimeout(() => {
      timedOut = true;
      runAbort.abort(new Timeout("RUN_TIMEOUT", `The run did not finish within ${runTimeoutMs / 1000} s.`));
      for (const id of pending.keys()) run.append({ type: "agent.skipped", agentId: id, reason: "run_timeout" });
      pending.clear();
      maybeFinish();
    }, runTimeoutMs);

    const isReady = (a: Agent) => a.dependsOn.every((d) => outputs.has(d));

    function pump() {
      for (const agent of pending.values()) {
        if (timedOut) break;
        if (running.size >= maxParallel) break;
        if (isReady(agent)) start(agent);
      }
      maybeFinish();
    }

    function start(agent: Agent) {
      pending.delete(agent.id);
      running.add(agent.id);
      run.append({ type: "agent.started", agentId: agent.id });

      const abort = new AbortController();
      const timer = setTimeout(
        () => abort.abort(new Timeout("AGENT_TIMEOUT", `No answer within ${agentTimeoutMs / 1000} s.`)),
        agentTimeoutMs,
      );
      const onRunAbort = () => abort.abort(runAbort.signal.reason);
      runAbort.signal.addEventListener("abort", onRunAbort, { once: true });

      let done = false; // late events from a stopped agent are dropped
      const inputs = agent.dependsOn.map((d) => ({ agentId: d, name: byId.get(d)!.name, ...outputs.get(d)! }));

      // Race the provider against the abort so a provider that ignores its signal cannot stall the run.
      const aborted = new Promise<never>((_, reject) =>
        abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true }),
      );
      const work = provider.work({ agent, inputs, isFinal: agent.id === plan.finalAgentId }, abort.signal, {
        searched: (tool, query, sources) => {
          if (!done) run.append({ type: "agent.searched", agentId: agent.id, tool, query, sources });
        },
        delta: (text) => {
          if (!done) run.delta(agent.id, text);
        },
      });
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

    function skipDependentsOf(failedId: string) {
      const blocked = new Set([failedId]);
      // Plan order is not always topological, so repeat until nothing changes.
      let changed = true;
      while (changed) {
        changed = false;
        for (const agent of pending.values()) {
          if (agent.dependsOn.some((d) => blocked.has(d))) {
            blocked.add(agent.id);
            pending.delete(agent.id);
            run.append({ type: "agent.skipped", agentId: agent.id, reason: "dependency_failed", blockedBy: failedId });
            changed = true;
          }
        }
      }
    }

    let finishing = false;
    function maybeFinish() {
      if (finishing || running.size > 0) return;
      if (!timedOut && [...pending.values()].some(isReady)) return;
      finishing = true;
      clearTimeout(runTimer);
      void finish().then(resolve);
    }

    async function finish() {
      const final = run.state.agents[plan.finalAgentId]!;
      if (final.status !== "succeeded") {
        const error = timedOut
          ? { code: "RUN_TIMEOUT", message: `The run did not finish within ${runTimeoutMs / 1000} s.` }
          : { code: "FINAL_AGENT_FAILED", message: "The final agent did not finish, so there is no report." };
        run.append({ type: "run.failed", error });
        return;
      }
      try {
        run.report = await options.writeReport(run, outputs);
        run.append({ type: "report.created", bytes: Buffer.byteLength(run.report) });
        run.append({ type: "run.succeeded" });
      } catch (err) {
        console.error("Writing the report failed:", err);
        run.append({ type: "run.failed", error: { code: "REPORT_FAILED", message: "The report could not be written." } });
      }
    }

    pump();
  });
}

function describeFailure(signal: AbortSignal, err: unknown): { code: string; message: string } {
  const reason = signal.aborted ? signal.reason : undefined;
  if (reason instanceof Timeout) return { code: reason.code, message: reason.message };
  if (err instanceof ProviderError) return { code: "PROVIDER_ERROR", message: err.message };
  console.error("Agent failed unexpectedly:", err);
  return { code: "AGENT_ERROR", message: "The agent failed unexpectedly." };
}
