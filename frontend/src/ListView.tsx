import type { PlanResponse } from "../../shared/schemas";
import type { AgentStatus, RunState } from "../../shared/runState";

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
        <p className="empty">Generate a plan to seat the agents. The front row is depth 0.</p>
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
          <h3 className="row-label">Row {depth + 1}</h3>
          <div className="row-agents">
            {ids.map((id) => {
              const agent = plan.plan.agents.find((item) => item.id === id);
              if (!agent) return null;
              const status: AgentStatus = run?.agents[id]?.status ?? "waiting";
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
                  <span className="card-status">{statusLabel(status)}</span>
                  <span className="card-deps">{deps.length ? `Depends on ${deps.join(", ")}` : "No dependencies"}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function statusLabel(status: AgentStatus): string {
  switch (status) {
    case "waiting":
      return "Waiting";
    case "running":
      return "Running";
    case "succeeded":
      return "Succeeded";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
  }
}
