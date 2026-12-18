import { useEffect, useRef, useState } from "react";
import type { PlanResponse } from "../../shared/schemas";
import { isTerminal, type RunState } from "../../shared/runState";
import { ApiRequestError, generatePlan, getHealth, startRun } from "./api";
import { DetailPanel } from "./DetailPanel";
import { ListView } from "./ListView";
import { useRunStream } from "./runReducer";

const DEMO_GOAL = "Compare the iPhone 17 Pro and Galaxy S26 Ultra and write a buying guide.";

export function App() {
  const [goal, setGoal] = useState("");
  const [planGoal, setPlanGoal] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [healthMode, setHealthMode] = useState<string | null>(null);
  const goalRef = useRef(goal);
  goalRef.current = goal;

  const { state: run, connectionError } = useRunStream(runId, plan?.order ?? []);
  const runActive = runId !== null && (run === null || !isTerminal(run.status));
  const busy = planning || starting || runActive;
  const goalMatches = plan !== null && goal === planGoal;

  useEffect(() => {
    getHealth()
      .then((health) => setHealthMode(health.mode))
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  function onGoal(next: string) {
    setGoal(next);
    if (planGoal !== null && next !== planGoal) {
      setPlan(null);
      setPlanGoal(null);
      setRunId(null);
      setPinnedId(null);
      setError(null);
    }
  }

  async function onGenerate() {
    const sent = goal;
    setPlanning(true);
    setError(null);
    try {
      const next = await generatePlan(sent);
      if (goalRef.current !== sent) return;
      setPlan(next);
      setPlanGoal(sent);
      setRunId(null);
      setPinnedId(null);
    } catch (err) {
      if (goalRef.current === sent) setError(messageOf(err));
    } finally {
      setPlanning(false);
    }
  }

  async function onPerform() {
    if (!plan || goal !== planGoal) return;
    setStarting(true);
    setError(null);
    try {
      const created = await startRun(plan.plan);
      setRunId(created.runId);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStarting(false);
    }
  }

  const followedId = followAgent(plan, run);
  const selectedId = pinnedId && plan?.plan.agents.some((agent) => agent.id === pinnedId) ? pinnedId : followedId;
  const selected = plan?.plan.agents.find((agent) => agent.id === selectedId) ?? null;
  const badge = run?.mode ?? healthMode;
  const barError = error ?? connectionError;

  return (
    <div className="hall">
      <header className="bar">
        <div className="brand">
          <p className="brand-name">Senfoni</p>
          <p className="brand-line">Your agents, conducted.</p>
        </div>
        <form
          className="goal-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void onGenerate();
          }}
        >
          <label className="goal-label" htmlFor="goal">
            Goal
          </label>
          <textarea
            id="goal"
            value={goal}
            placeholder={DEMO_GOAL}
            maxLength={1000}
            readOnly={runActive}
            title={runActive ? "The goal is locked while the agents perform." : undefined}
            onChange={(event) => onGoal(event.target.value)}
          />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {planning ? "Generating…" : "Generate"}
            </button>
            <button type="button" disabled={!goalMatches || busy} onClick={() => void onPerform()}>
              Perform
            </button>
          </div>
        </form>
        <div className="readout">
          <p className="status" role="status">
            {statusText(planning, plan !== null, run)}
            <Elapsed startedAt={run?.startedAt} endedAt={run?.endedAt} running={run?.status === "running"} />
          </p>
          <p className={`badge badge-${badgeLabel(badge)}`}>{badgeLabel(badge)}</p>
          {run?.reportBytes ? (
            <a className="report" href={`/api/runs/${run.runId}/report`}>
              Download report
            </a>
          ) : null}
          {barError ? <p className="bar-error">{barError}</p> : null}
        </div>
      </header>
      <div className="stage">
        <ListView plan={plan} run={run} selectedId={selectedId} onSelect={setPinnedId} />
        <DetailPanel plan={plan?.plan ?? null} agent={selected} state={selectedId ? (run?.agents[selectedId] ?? null) : null} />
      </div>
    </div>
  );
}

/** Counts up once a second, then freezes when the run reaches a terminal event. */
function Elapsed({ startedAt, endedAt, running }: { startedAt?: number; endedAt?: number; running: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  if (!startedAt) return null;
  return <span className="elapsed"> {formatElapsed(startedAt, endedAt)}</span>;
}

function followAgent(plan: PlanResponse | null, run: RunState | null): string | null {
  if (!plan) return null;
  let best: { id: string; at: number } | null = null;
  for (const id of plan.order) {
    const startedAt = run?.agents[id]?.startedAt;
    if (startedAt != null && (best === null || startedAt >= best.at)) best = { id, at: startedAt };
  }
  return best?.id ?? plan.order[0] ?? null;
}

function statusText(planning: boolean, hasPlan: boolean, run: RunState | null): string {
  if (planning) return "Generating the plan";
  if (run?.status === "pending" || run?.status === "running") return "Performing";
  if (run?.status === "succeeded") return "Complete";
  if (run?.status === "failed") return run.error?.message ?? "The run failed";
  if (hasPlan) return "Plan ready";
  return "Waiting";
}

function formatElapsed(startedAt: number, endedAt?: number): string {
  const seconds = Math.max(0, Math.floor(((endedAt ?? Date.now()) - startedAt) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function badgeLabel(mode: string | null): string {
  if (mode === "grok") return "live";
  if (mode === "fixture") return "fixture";
  return "…";
}

function messageOf(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "Something went wrong.";
}
