import { useEffect, useRef } from "react";
import type { Agent, Plan } from "../../shared/schemas";
import type { AgentState } from "../../shared/runState";
import { formatDuration, statusLabel } from "./ListView";

interface DetailPanelProps {
  plan: Plan | null;
  agent: Agent | null;
  state: AgentState | null;
}

export function DetailPanel({ plan, agent, state }: DetailPanelProps) {
  if (!plan || !agent) {
    return (
      <aside className="panel">
        <p className="empty">Select an agent to see its task, searches and live output.</p>
      </aside>
    );
  }

  const names = new Map(plan.agents.map((item) => [item.id, item.name]));
  const dependents = plan.agents.filter((item) => item.dependsOn.includes(agent.id));
  const searches = state?.searches ?? [];
  const sources = state?.sources ?? [];
  const status = state?.status ?? "waiting";
  const duration = formatDuration(state?.startedAt, state?.endedAt);

  return (
    <aside className="panel" aria-label={`${agent.name} details`}>
      <header className="panel-head">
        <h2>{agent.name}</h2>
        <p className="panel-status" data-status={status}>
          <span className="status-dot" aria-hidden="true" />
          {statusLabel(status)}
          {duration ? ` in ${duration}` : null}
          <span className="panel-role">{agent.role}</span>
        </p>
        <p className="panel-task">{agent.task}</p>
      </header>

      {status === "failed" && state?.error ? (
        <p className="notice notice-fail" role="status">
          {state.error.message}
        </p>
      ) : null}
      {status === "skipped" && state ? (
        <p className="notice" role="status">
          {skipText(state, names)}
        </p>
      ) : null}

      <section>
        <h3>Output</h3>
        <Output key={agent.id} text={state?.text ?? ""} streaming={status === "running"} waiting={status === "waiting"} />
      </section>

      <section>
        <h3>Searches{searches.length ? ` (${searches.length})` : ""}</h3>
        {searches.length === 0 ? (
          <p className="quiet">{agent.tools.length ? "No searches yet." : "This agent has no search tools."}</p>
        ) : (
          <ul className="search-list">
            {searches.map((search, index) => (
              <li key={`${search.at}-${index}`}>
                <span className="search-tool">{toolLabel(search.tool)}</span>
                <span>{search.query}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Sources{sources.length ? ` (${sources.length})` : ""}</h3>
        {sources.length === 0 ? (
          <p className="quiet">No sources yet.</p>
        ) : (
          <ul className="source-list">
            {sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.title || hostOf(source.url)}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>In the plan</h3>
        <dl className="facts">
          <dt>Delivers</dt>
          <dd>{agent.expectedOutput}</dd>
          <dt>Tools</dt>
          <dd>{agent.tools.length ? agent.tools.map(toolLabel).join(", ") : "None"}</dd>
          <dt>Needs</dt>
          <dd>{agent.dependsOn.length ? agent.dependsOn.map((id) => names.get(id) ?? id).join(", ") : "Nothing"}</dd>
          <dt>Feeds</dt>
          <dd>{dependents.length ? dependents.map((item) => item.name).join(", ") : "The final report"}</dd>
        </dl>
      </section>
    </aside>
  );
}

/** Streamed text that keeps the newest line in view, unless the reader scrolled up. */
function Output({ text, streaming, waiting }: { text: string; streaming: boolean; waiting: boolean }) {
  const ref = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (el && streaming && pinned.current) el.scrollTop = el.scrollHeight;
  }, [text, streaming]);

  if (!text) {
    return <p className="quiet">{waiting ? "Starts when its inputs are ready." : streaming ? "Working…" : "No output."}</p>;
  }
  return (
    <pre
      ref={ref}
      className="output"
      data-streaming={streaming}
      tabIndex={0}
      onScroll={(event) => {
        const el = event.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {text}
    </pre>
  );
}

function toolLabel(tool: string): string {
  if (tool === "web_search") return "Web";
  if (tool === "x_search") return "X";
  return tool;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function skipText(state: AgentState, names: Map<string, string>): string {
  if (state.skipReason === "run_timeout") return "Skipped because the run ran out of time.";
  const blocker = state.blockedBy ? (names.get(state.blockedBy) ?? state.blockedBy) : "a dependency";
  return `Skipped because ${blocker} failed.`;
}
