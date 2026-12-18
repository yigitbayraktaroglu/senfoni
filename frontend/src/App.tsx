import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import type { PlanResponse } from "../../shared/schemas";
import { isTerminal, type RunState } from "../../shared/runState";
import { ApiRequestError, generatePlan, getHealth, startRun } from "./api";
import { DEMO, downloadDemoReport } from "./demo/client";
import { SCENARIOS } from "./demo/scenarios";
import { ConductorPanel, DetailPanel } from "./DetailPanel";
import { CONDUCTOR_ID, ListView } from "./ListView";
import { ProviderCounts } from "./ToolActivity";
import { Walkthrough } from "./Walkthrough";
import { useSound } from "./sound";
import { useRunStream } from "./runReducer";

const StageView = lazy(() => import("./stage/StageView"));

type View = "stage" | "list";
const VIEW_KEY = "senfoni.view";

const DEMO_GOAL = "Compare the iPhone 17 Pro and Galaxy S26 Ultra and write a buying guide.";

export function App() {
  const [goal, setGoal] = useState(DEMO ? SCENARIOS[0]!.goal : "");
  const [planGoal, setPlanGoal] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Awaited<ReturnType<typeof getHealth>> | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [stageError, setStageError] = useState<string | null>(() => (hasWebGL() ? null : "This browser cannot draw the stage (no WebGL)."));
  const goalRef = useRef(goal);
  goalRef.current = goal;

  const { state: run, connectionError } = useRunStream(runId, plan?.order ?? [], (event) => {
    if (event.type === "run.succeeded") setPinnedId(null);
  });
  const sound = useSound(run, plan?.plan, Boolean(connectionError));
  const runActive = runId !== null && (run === null || !isTerminal(run.status));
  const busy = planning || starting || runActive;
  const goalMatches = plan !== null && goal === planGoal;

  useEffect(() => {
    getHealth()
      .then(setHealth)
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
    if (!plan || planGoal === null || goal !== planGoal) return;
    sound.start();
    setStarting(true);
    setError(null);
    try {
      const created = await startRun(planGoal, plan.plan);
      setRunId(created.runId);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStarting(false);
    }
  }

  const followedId = followAgent(plan, run);
  const pinnedValid = pinnedId === CONDUCTOR_ID || (pinnedId !== null && plan?.plan.agents.some((agent) => agent.id === pinnedId));
  const selectedId = pinnedValid ? pinnedId : followedId;
  const selected = plan?.plan.agents.find((agent) => agent.id === selectedId) ?? null;
  const badge = run?.mode ?? health?.mode ?? null;
  const barError = error ?? connectionError;
  const shownView: View = view === "stage" && stageError === null ? "stage" : "list";

  function chooseView(next: View) {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage can be blocked; the choice then lasts for this page only.
    }
  }

  return (
    <div className="hall">
      <header className="bar">
        <div className="brand">
          <p className="brand-name">Senfoni</p>
          <p className="brand-line">Your agents, conducted.</p>
          <Walkthrough />
          <button
            className="sound-toggle"
            type="button"
            aria-label="Sound"
            aria-pressed={sound.enabled}
            disabled={!sound.available}
            onClick={() => sound.toggle(runActive || starting)}
          >
            <span aria-hidden="true">♫</span> Sound {sound.available ? (sound.enabled ? "on" : "off") : "unavailable"}
          </button>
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
          {DEMO ? (
            <>
              <select
                id="goal"
                value={goal}
                disabled={runActive}
                title={runActive ? "The goal is locked while the agents perform." : undefined}
                onChange={(event) => onGoal(event.target.value)}
              >
                {SCENARIOS.map((scenario) => (
                  <option key={scenario.goal} value={scenario.goal}>
                    {scenario.goal}
                  </option>
                ))}
              </select>
              <p className="goal-hint">{SCENARIOS.find((scenario) => scenario.goal === goal)?.hint}</p>
            </>
          ) : (
            <textarea
              id="goal"
              value={goal}
              placeholder={DEMO_GOAL}
              maxLength={1000}
              readOnly={runActive}
              title={runActive ? "The goal is locked while the agents perform." : undefined}
              onChange={(event) => onGoal(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
          )}
          <div className="actions">
            <button type="submit" disabled={busy} title="Generate (⌘ Enter)">
              {planning ? "Generating…" : "Generate"}
            </button>
            <button type="button" disabled={!goalMatches || busy} onClick={() => void onPerform()}>
              Perform
            </button>
          </div>
        </form>
        <div className="readout">
          <div className="readout-line">
            <p className="status" role="status" data-run={run?.status ?? "idle"}>
              {statusText(planning, plan !== null, run)}
              <Elapsed startedAt={run?.startedAt} endedAt={run?.endedAt} running={run?.status === "running"} />
            </p>
            <p className={`badge badge-${badgeLabel(badge)}`} title={badgeTitle(badge)}>
              {badgeLabel(badge)}
            </p>
          </div>
          <ProviderCounts run={run} enabled={badge === "fixture" || Boolean(health?.olostep)} />
          {run && plan ? <Progress run={run} total={plan.order.length} /> : null}
          {run?.status === "failed" && run.error ? <p className="bar-error">{run.error.message}</p> : null}
          {barError ? <p className="bar-error">{barError}</p> : null}
          {run?.reportBytes ? (
            <a
              className="report"
              href={`/api/runs/${run.runId}/report`}
              download
              onClick={DEMO ? (e) => { e.preventDefault(); void downloadDemoReport(`/api/runs/${run.runId}/report`); } : undefined}
            >
              {plan?.plan.answerForm === "report" ? "Download report" : "Download answer"}
            </a>
          ) : null}
        </div>
      </header>
      <div className="stage">
        <div className="main">
          <div className="view-switch" role="group" aria-label="View">
            {(["stage", "list"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={shownView === option}
                disabled={option === "stage" && stageError !== null}
                title={option === "stage" && stageError ? stageError : undefined}
                onClick={() => chooseView(option)}
              >
                {option === "stage" ? "Stage" : "List"}
              </button>
            ))}
          </div>
          {shownView === "stage" ? (
            <StageBoundary onError={(message) => setStageError(message)}>
              <Suspense fallback={<div className="stage-view stage-loading">Setting the stage…</div>}>
                <StageView plan={plan} run={run} selectedId={selectedId} onSelect={setPinnedId} />
              </Suspense>
            </StageBoundary>
          ) : (
            <>
              {stageError && view === "stage" ? <p className="stage-fallback">{stageError} Showing the list.</p> : null}
              <ListView plan={plan} run={run} selectedId={selectedId} onSelect={setPinnedId} />
            </>
          )}
        </div>
        {plan && selectedId === CONDUCTOR_ID ? (
          <ConductorPanel plan={plan.plan} run={run} />
        ) : (
          <DetailPanel plan={plan?.plan ?? null} agent={selected} state={selectedId ? (run?.agents[selectedId] ?? null) : null} />
        )}
      </div>
    </div>
  );
}

function initialView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "stage";
  } catch {
    return "stage";
  }
}

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** If the stage fails to load or render, the list takes over; the run itself is unaffected. */
class StageBoundary extends Component<{ children: ReactNode; onError: (message: string) => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Stage failed", error);
    this.props.onError("The stage could not be drawn.");
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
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

/** Until a card is clicked, the panel follows the conductor while it reviews or after it answered, else the agent that started last. */
function followAgent(plan: PlanResponse | null, run: RunState | null): string | null {
  if (!plan) return null;
  const phase = run?.conductor.phase;
  if (phase === "closing" || phase === "answered" || phase === "delivered") return CONDUCTOR_ID;
  let best: { id: string; at: number } | null = null;
  for (const id of plan.order) {
    const startedAt = run?.agents[id]?.startedAt;
    if (startedAt != null && (best === null || startedAt >= best.at)) best = { id, at: startedAt };
  }
  return best?.id ?? plan.order[0] ?? null;
}

/** How many agents have ended, and a bar split by outcome. */
function Progress({ run, total }: { run: RunState; total: number }) {
  const count = (status: string) => Object.values(run.agents).filter((agent) => agent.status === status).length;
  const done = count("succeeded");
  const failed = count("failed");
  const skipped = count("skipped");
  const running = count("running");
  const ended = done + failed + skipped;
  const parts = [`${ended} of ${total} agents finished`];
  if (running) parts.push(`${running} running`);
  if (failed) parts.push(`${failed} failed`);
  if (skipped) parts.push(`${skipped} skipped`);
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return (
    <div className="progress">
      <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={ended}>
        <span className="progress-done" style={{ width: pct(done) }} />
        <span className="progress-failed" style={{ width: pct(failed) }} />
        <span className="progress-skipped" style={{ width: pct(skipped) }} />
      </div>
      <p className="progress-text">{parts.join(", ")}</p>
    </div>
  );
}

function statusText(planning: boolean, hasPlan: boolean, run: RunState | null): string {
  if (planning) return "Generating the plan";
  if (run?.conductor.phase === "closing") return "Conductor reviewing";
  if (run?.conductor.phase === "sentBack") return "Agents working again";
  if (run?.status === "pending" || run?.status === "running") return "Performing";
  if (run?.status === "succeeded") return "Finished";
  if (run?.status === "failed") return "Run failed";
  if (hasPlan) return "Plan ready";
  return "Waiting for a goal";
}

function badgeTitle(mode: string | null): string | undefined {
  if (mode === "grok") return "Agents run on Grok with live web and X search.";
  if (mode === "fixture") return "Synthetic demo data, no API calls.";
  return undefined;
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
