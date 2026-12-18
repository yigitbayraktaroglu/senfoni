import type { AgentState } from "./runState";
import type { Agent, Source, ToolName } from "./schemas";

export function agentTools(agent: Agent): ToolName[] {
  return agent.operation ? [agent.operation.name] : agent.tools;
}

export const toolLabels: Record<ToolName, string> = {
  web_search: "Grok Web",
  x_search: "Grok X",
  olostep_search: "Olostep Search",
  olostep_scrape: "Olostep Scrape",
  olostep_crawl: "Olostep Crawl",
  olostep_batch: "Olostep Batch",
};

// A citation can lack a matching tool event. Never infer attribution from a plan.
export function gatheredSources(agents: AgentState[]) {
  const sources = new Map<string, { source: Source; tools: Set<ToolName> }>();
  for (const agent of agents) {
    if (!agent || agent.status !== "succeeded") continue;
    for (const source of agent.sources) {
      const row = sources.get(source.url) ?? { source, tools: new Set<ToolName>() };
      for (const search of agent.searches) {
        if (search.sources.some((s) => s.url === source.url)) row.tools.add(search.tool);
      }
      sources.set(source.url, row);
    }
  }
  return [...sources.values()];
}
