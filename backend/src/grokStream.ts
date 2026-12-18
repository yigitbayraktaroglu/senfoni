/**
 * Maps Grok Responses stream events to Senfoni's searched/delta callbacks and collects
 * the answer. Event shapes were recorded in Phase 0 (see the smoke script):
 * - web_search: query and sources arrive in response.output_item.done (web_search_call).
 * - x_search: a custom_tool_call named x_*, with the query as JSON in item.input.
 * - citations: response.output_text.annotation.added with type url_citation.
 * - function calls (conductor tools): response.output_item.done with a function_call item.
 */
import type { Source } from "../../shared/schemas";
import { ProviderError, type WorkEmit, type WorkResult } from "./provider";

export class StreamCollector {
  private readonly text: string[] = [];
  private readonly cited = new Map<string, Source>();
  private readonly searched = new Map<string, Source>();
  /** Conductor calls in order, deduplicated across output events. */
  readonly calls: Array<{ name: string; arguments: string; callId?: string }> = [];
  /** Usage from response.completed, for cost logging. */
  usage?: { costUsd?: number; searches?: number };

  constructor(private readonly emit: WorkEmit) {}

  /** Handles one stream event. Throws ProviderError when Grok reports a failure. */
  handle(event: any): void {
    switch (event?.type) {
      case "response.output_item.added": {
        const item = event.item;
        if (!item?.id) return;
        if (item.type === "web_search_call" && item.action?.type === "search") {
          this.emit.toolStarted?.("web_search", item.action.query || "Searching the web…", item.id);
        } else if (item.type === "custom_tool_call" && item.name?.startsWith("x_")) {
          this.emit.toolStarted?.("x_search", xQuery(item.input) || "Searching X…", item.id);
        }
        return;
      }
      case "response.output_text.delta":
        if (event.delta) {
          this.text.push(event.delta);
          this.emit.delta(event.delta);
        }
        return;

      case "response.output_text.annotation.added": {
        const a = event.annotation;
        if (a?.type === "url_citation" && a.url) addSource(this.cited, a.url, a.title);
        return;
      }

      case "response.output_item.done": {
        const item = event.item;
        if (item?.type === "web_search_call") {
          const sources: Source[] = (item.action?.sources ?? [])
            .filter((s: any) => typeof s?.url === "string")
            .map((s: any) => (s.title ? { url: s.url, title: s.title } : { url: s.url }));
          for (const s of sources) addSource(this.searched, s.url, s.title);
          // Some web_search_call items carry no query (not a search, e.g. opening a page): no note on stage.
          const query = String(item.action?.query ?? "").trim();
          if (query || (item.id && item.action?.type === "search")) this.emit.searched("web_search", query || "Web search", sources, { callId: item.id });
        } else if (item?.type === "function_call") {
          this.calls.push({ callId: item.call_id, name: String(item.name ?? ""), arguments: String(item.arguments ?? "") });
        } else if (item?.type === "custom_tool_call" && String(item.name ?? "").startsWith("x_")) {
          const query = xQuery(item.input).trim();
          if (query || item.id) this.emit.searched("x_search", query || "X search", [], { callId: item.id });
        }
        return;
      }

      case "response.completed": {
        // Some streams only include function calls in the completed response.
        for (const item of event.response?.output ?? []) {
          if (item?.type === "function_call" && item.call_id && !this.calls.some((c) => c.callId === item.call_id)) {
            this.handle({ type: "response.output_item.done", item });
          }
        }
        const u = event.response?.usage;
        const ticks = u?.cost_in_usd_ticks; // 1 USD = 1e10 ticks
        const tools = u?.server_side_tool_usage_details;
        this.usage = {
          costUsd: typeof ticks === "number" ? ticks / 1e10 : undefined,
          searches: tools ? (tools.web_search_calls ?? 0) + (tools.x_search_calls ?? 0) : undefined,
        };
        return;
      }

      case "response.failed":
      case "error":
        console.error("Grok stream error:", JSON.stringify(event).slice(0, 500));
        throw new ProviderError("Grok could not finish this agent.");
    }
  }

  /** The text streamed so far, trimmed. */
  get textSoFar(): string {
    return this.text.join("").trim();
  }

  sources(): Source[] {
    return [...(this.cited.size ? this.cited : this.searched).values()];
  }

  /** The answer and its sources: cited links first, otherwise what the searches returned. */
  result(): WorkResult {
    const output = this.text.join("").trim();
    if (!output) throw new ProviderError("Grok returned an empty answer.");
    return { output, sources: this.sources() };
  }
}

function addSource(map: Map<string, Source>, url: string, title?: unknown): void {
  if (map.has(url)) return;
  // Grok uses citation numbers ("1", "2") as titles; those are not useful labels.
  map.set(url, typeof title === "string" && title && !/^\d+$/.test(title) ? { url, title } : { url });
}

function xQuery(input: unknown): string {
  try {
    const parsed = JSON.parse(String(input));
    return typeof parsed?.query === "string" ? parsed.query : "";
  } catch {
    return "";
  }
}
