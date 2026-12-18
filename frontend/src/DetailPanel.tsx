import type { Agent, Plan } from "../../shared/schemas";
import type { AgentState } from "../../shared/runState";

interface DetailPanelProps {
  plan: Plan | null;
  agent: Agent | null;
  state: AgentState | null;
}

export function DetailPanel({ plan, agent, state }: DetailPanelProps) {
  if (!plan || !agent) {
    return (
      <aside className="panel">
        <p className="empty">Agent details show up here.</p>
      </aside>
    );
  }

  const names = new Map(plan.agents.map((item) => [item.id, item.name]));
  const dependents = plan.agents.filter((item) => item.dependsOn.includes(agent.id));
  const searches = state?.searches ?? [];
  const sources = state?.sources ?? [];

  return (
    <aside className="panel">
      <header className="panel-head">
        <h2>{agent.name}</h2>
        <p className="card-role">{agent.role}</p>
      </header>

      <section>
        <h3>Task</h3>
        <p>{agent.task}</p>
      </section>
      <section>
        <h3>Expected output</h3>
        <p>{agent.expectedOutput}</p>
      </section>
      <section>
        <h3>Tools</h3>
        <p>{agent.tools.length ? agent.tools.join(", ") : "None"}</p>
      </section>
      <section>
        <h3>Dependencies</h3>
        <p>{agent.dependsOn.length ? agent.dependsOn.map((id) => names.get(id) ?? id).join(", ") : "None"}</p>
      </section>
      <section>
        <h3>Dependents</h3>
        <p>{dependents.length ? dependents.map((item) => item.name).join(", ") : "None"}</p>
      </section>

      {state?.status === "failed" && state.error ? (
        <p className="notice notice-fail" role="status">
          {state.error.message}
        </p>
      ) : null}
      {state?.status === "skipped" ? (
        <p className="notice" role="status">
          {skipText(state, names)}
        </p>
      ) : null}

      <section>
        <h3>Searches</h3>
        {searches.length === 0 ? (
          <p className="quiet">No searches yet.</p>
        ) : (
          <ul className="search-list">
            {searches.map((search, index) => (
              <li key={`${search.at}-${index}`}>
                <span className="search-tool">{search.tool}</span>
                <span>{search.query}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3>Output</h3>
        {state?.text ? <pre className="output">{state.text}</pre> : <p className="quiet">No text yet.</p>}
      </section>
      <section>
        <h3>Sources</h3>
        {sources.length === 0 ? (
          <p className="quiet">No sources yet.</p>
        ) : (
          <ul className="source-list">
            {sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.title || source.url}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}

function skipText(state: AgentState, names: Map<string, string>): string {
  if (state.skipReason === "run_timeout") return "Skipped because the run timed out.";
  const blocker = state.blockedBy ? (names.get(state.blockedBy) ?? state.blockedBy) : "a dependency";
  return `Skipped because ${blocker} failed.`;
}
