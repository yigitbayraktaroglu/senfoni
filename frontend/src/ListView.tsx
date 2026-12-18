import { agentTools } from "../../shared/tools";
import { ToolTags } from "./ToolActivity";
import type { PlanResponse } from "../../shared/schemas";
import type { AgentState, AgentStatus, ConductorPhase, RunState } from "../../shared/runState";

/** Selection key for the conductor's card; agent ids are snake_case, so this cannot clash. */
export const CONDUCTOR_ID = "__conductor";

interface ListViewProps {
  plan: PlanResponse | null;
  run: RunState | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ListView({ plan, run, selectedId, onSelect }: ListViewProps) {
  if (!plan) {
    return (
      <div className="rows">
        <div className="empty-stage">
          <p className="empty-title">No plan yet</p>
          <p className="empty">
            Describe a goal and press Generate. The planner seats a team of agents here, one row for each step, and
            agents in the same row work at the same time.
          </p>
        </div>
      </div>
    );
  }

  const names = new Map(plan.plan.agents.map((agent) => [agent.id, agent.name]));
  const maxDepth = plan.order.reduce((max, id) => Math.max(max, plan.depths[id] ?? 0), 0);
  const rows: string[][] = [];
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    rows.push(plan.order.filter((id) => (plan.depths[id] ?? 0) === depth));
  }

  const phase: ConductorPhase | "planned" = run?.conductor.phase ?? "planned";
  const sentBack = run?.conductor.notes.length ?? 0;
  return (
    <div className="rows">
      <h2 className="plan-name">{plan.plan.name}</h2>
      <section className="row conductor-row" aria-label="Conductor">
        <div className="row-head">
          <h3 className="row-label">Conductor</h3>
          <p className="row-hint">Plans, reviews, answers</p>
        </div>
        <div className="row-agents">
          <button
            type="button"
            className="card conductor-card"
            data-status={conductorStatus(phase)}
            aria-pressed={selectedId === CONDUCTOR_ID}
            onClick={() => onSelect(CONDUCTOR_ID)}
          >
            <span className="card-title">
              <span className="card-name">Conductor</span>
              <span className="final-mark">{plan.plan.answerForm === "report" ? "Delivers a report" : "Answers you"}</span>
            </span>
            <span className="card-status">
              <span className="status-dot" aria-hidden="true" />
              {conductorLabel(phase)}
              {sentBack ? <span className="card-meta">{sentBack} sent back</span> : null}
            </span>
          </button>
        </div>
      </section>
      {rows.map((ids, depth) => (
        <section className="row" key={depth} aria-label={`Row ${depth + 1}`}>
          <div className="row-head">
            <h3 className="row-label">Row {depth + 1}</h3>
            <p className="row-hint">{depth === 0 ? "Starts at once" : `After row ${depth}`}</p>
          </div>
          <div className="row-agents">
            {ids.map((id) => {
              const agent = plan.plan.agents.find((item) => item.id === id);
              if (!agent) return null;
              const state = run?.agents[id];
              const status: AgentStatus = state?.status ?? "waiting";
              const deps = agent.dependsOn.map((dep) => names.get(dep) ?? dep);
              return (
                <button
                  key={id}
                  type="button"
                  className="card"
                  data-status={status}
                  aria-pressed={selectedId === id}
                  onClick={() => onSelect(id)}
                >
                  <span className="card-title">
                    <span className="card-name">{agent.name}</span>
                    {agent.role === "writer" ? <span className="final-mark">Report</span> : null}
                  </span>
                  <span className="card-role">{agent.operation ? "Direct operation" : "Grok · " + agent.role}</span>
                  <ToolTags tools={agentTools(agent)} state={state} />
                  <span className="card-status">
                    <span className="status-dot" aria-hidden="true" />
                    {statusLabel(status)}
                    {state ? <span className="card-meta">{cardMeta(state)}</span> : null}
                  </span>
                  {state?.note ? <span className="card-note">Sent back: {state.note}</span> : null}
                  <span className="card-deps">{deps.length ? `Needs ${deps.join(", ")}` : "No dependencies"}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function statusLabel(status: AgentStatus): string {
  switch (status) {
    case "waiting":
      return "Waiting";
    case "running":
      return "Running";
    case "succeeded":
      return "Done";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
  }
}

/** Duration once an agent ends, the search count while it runs, and the attempt after the first. */
export function cardMeta(state: AgentState): string {
  const parts: string[] = [];
  if (state.attempt > 1) parts.push(`Attempt ${state.attempt}`);
  if (state.status === "running") {
    const n = state.activeTools.length + state.searches.filter((s) => !s.rejected).length;
    if (n) parts.push(`${n} ${n === 1 ? "call" : "calls"}`);
  } else {
    const duration = formatDuration(state.startedAt, state.endedAt);
    if (duration) parts.push(duration);
  }
  return parts.join(", ");
}

export function conductorLabel(phase: ConductorPhase | "planned"): string {
  switch (phase) {
    case "planned":
      return "Plan ready";
    case "waiting":
      return "Waiting for the agents";
    case "closing":
      return "Reviewing the results";
    case "sentBack":
      return "Waiting for the agents it sent back";
    case "answered":
      return "Answered";
    case "delivered":
      return "Delivered the report";
  }
}

/** The conductor's card reuses the agent status styles: lit while it reviews. */
function conductorStatus(phase: ConductorPhase | "planned"): AgentStatus {
  if (phase === "closing") return "running";
  if (phase === "answered" || phase === "delivered") return "succeeded";
  return "waiting";
}

export function formatDuration(startedAt?: number, endedAt?: number): string | null {
  if (startedAt == null || endedAt == null) return null;
  return `${Math.max(0, (endedAt - startedAt) / 1000).toFixed(1)} s`;
}
