import { useEffect, useState } from "react";
import type { AgentState, RunState } from "../../shared/runState";
import { isOlostepTool, OLOSTEP_LIMIT, type ToolName } from "../../shared/schemas";
import { gatheredSources, toolLabels } from "../../shared/tools";

export function ProviderCounts({ run, enabled }: { run: RunState | null; enabled: boolean }) {
  const { grok, olostep, limit } = run?.toolCounts ?? { grok: 0, olostep: 0, limit: OLOSTEP_LIMIT };
  return (
    <div className="provider-counts" aria-label="Tool usage across all attempts">
      <span data-provider="grok" title="Grok Web and X tool calls across all attempts">
        Grok <b>{grok} {grok === 1 ? "call" : "calls"}</b>
      </span>
      <span data-provider="olostep" title="Olostep operations used out of the run allowance">
        Olostep <b>{enabled ? `${olostep}/${limit}` : "off"}</b>
      </span>
    </div>
  );
}

export function ToolTags({ tools, state, compact }: { tools: ToolName[]; state?: AgentState; compact?: boolean }) {
  if (!tools.length) return null;
  const active = (tool: ToolName) => state?.activeTools.some((call) => call.tool === tool) ?? false;
  const names = tools.map((t) => toolLabels[t]).join(", ");
  const shown = compact && tools.length > 2 ? [...tools].sort((a, b) => Number(active(b)) - Number(active(a))).slice(0, 1) : tools;
  return (
    <span className="tool-tags" title={names}>
      {shown.map((t) => (
        <span key={t} data-provider={isOlostepTool(t) ? "olostep" : "grok"} data-active={active(t)}>
          {compact && shown.length > 1 && shown.every(isOlostepTool) && t !== shown[0] ? toolLabels[t].replace("Olostep ", "") : toolLabels[t]}
        </span>
      ))}
      {shown.length < tools.length && <span>+{tools.length - shown.length}</span>}
    </span>
  );
}

function seconds(ms: number) {
  return ms < 100 ? "<0.1s" : (ms / 1000).toFixed(1) + "s";
}

function Running({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return <span>Running · {seconds(now - start)}</span>;
}

export function ToolActivity({ agent }: { agent: AgentState | null }) {
  if (!agent || !(agent.activeTools.length || agent.searches.length)) return null;
  return (
    <section>
      <h3>Tool activity</h3>
      <ul className="tool-feed">
        {agent.activeTools.map((call) => (
          <li key={call.callId}>
            <ToolTags tools={[call.tool]} state={agent} />
            <Running start={call.at} />
            <p>{call.query}</p>
          </li>
        ))}
        {[...agent.searches].reverse().map((call, index) => (
          <li key={`done-${call.at}-${index}`}>
            <ToolTags tools={[call.tool]} />
            <span className={call.issue ? "tool-warning" : "tool-done"}>
              {call.rejected ? "Skipped" : call.issue ? (call.sources.length ? "Partial" : "Failed") : "✓ Done"}
              {call.duration !== undefined && " · " + seconds(call.duration)}
            </span>
            <p>{call.query}{call.issue && <em> · {call.issue}</em>}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SourceList({ agents }: { agents: AgentState[] }) {
  const rows = gatheredSources(agents);
  if (!rows.length) return null;
  return (
    <section>
      <h3>Sources ({rows.length})</h3>
      <ul className="tool-feed">
        {rows.map(({ source, tools }) => (
          <li key={source.url}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a>
            <ToolTags tools={[...tools]} />
          </li>
        ))}
      </ul>
    </section>
  );
}
