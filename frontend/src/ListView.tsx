import type { PlanResponse } from "../../shared/schemas";
import type { AgentState, AgentStatus, RunState } from "../../shared/runState";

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

  return (
    <div className="rows">
      <h2 className="plan-name">{plan.plan.name}</h2>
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
                    {agent.id === plan.plan.finalAgentId ? <span className="final-mark">Final</span> : null}
                  </span>
                  <span className="card-role">{agent.role}</span>
                  <span className="card-status">
                    <span className="status-dot" aria-hidden="true" />
                    {statusLabel(status)}
                    {state ? <span className="card-meta">{cardMeta(state)}</span> : null}
                  </span>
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

/** Duration once an agent ends; the search count while it runs. */
function cardMeta(state: AgentState): string {
  const duration = formatDuration(state.startedAt, state.endedAt);
  if (state.status === "running") {
    const n = state.searches.length;
    return n ? `${n} ${n === 1 ? "search" : "searches"}` : "";
  }
  return duration ?? "";
}

export function formatDuration(startedAt?: number, endedAt?: number): string | null {
  if (startedAt == null || endedAt == null) return null;
  return `${Math.max(0, (endedAt - startedAt) / 1000).toFixed(1)} s`;
}
