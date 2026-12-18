import { describe, expect, it } from "vitest";
import type { Agent } from "../../shared/schemas";
import { StreamCollector } from "../src/grokStream";
import { truncateInputs, workerSystemPrompt, workerUserMessage } from "../src/prompts";
import { ProviderError, type WorkRequest } from "../src/provider";

function collect() {
  const searched: Array<[string, string, number]> = [];
  const deltas: string[] = [];
  const c = new StreamCollector({
    searched: (tool, query, sources) => searched.push([tool, query, sources.length]),
    delta: (t) => deltas.push(t),
  });
  return { c, searched, deltas };
}

// Shapes recorded from the live stream in Phase 0 (trimmed).
const webSearchAdded = { type: "response.output_item.added", item: { type: "web_search_call", action: { type: "search", query: "", sources: [] } } };
const webSearchDone = {
  type: "response.output_item.done",
  item: {
    type: "web_search_call", status: "completed",
    action: { type: "search", query: "Galaxy S26 Ultra launch price", sources: [{ type: "url", url: "https://a.example" }, { type: "url", url: "https://b.example" }] },
  },
};
const xSearchDone = {
  type: "response.output_item.done",
  item: { type: "custom_tool_call", name: "x_keyword_search", status: "completed", input: '{"query":"S26 Ultra battery","limit":"10","mode":"Latest"}' },
};
const citation = (url: string, title = "1") => ({ type: "response.output_text.annotation.added", annotation: { type: "url_citation", url, title } });
const delta = (text: string) => ({ type: "response.output_text.delta", delta: text });

describe("StreamCollector", () => {
  it("reports web and X searches once each, when they complete", () => {
    const { c, searched } = collect();
    for (const e of [webSearchAdded, webSearchDone, xSearchDone]) c.handle(e);
    expect(searched).toEqual([
      ["web_search", "Galaxy S26 Ultra launch price", 2],
      ["x_search", "S26 Ultra battery", 0],
    ]);
  });

  it("streams text and returns cited sources without numeric titles", () => {
    const { c, deltas } = collect();
    for (const e of [delta("Hello "), delta("world."), citation("https://a.example"), citation("https://a.example"), citation("https://c.example", "Review")]) c.handle(e);
    expect(deltas).toEqual(["Hello ", "world."]);
    expect(c.result()).toEqual({ output: "Hello world.", sources: [{ url: "https://a.example" }, { url: "https://c.example", title: "Review" }] });
  });

  it("falls back to search sources when nothing was cited", () => {
    const { c } = collect();
    for (const e of [webSearchDone, delta("Answer")]) c.handle(e);
    expect(c.result().sources.map((s) => s.url)).toEqual(["https://a.example", "https://b.example"]);
  });

  it("skips search items without a query but keeps their sources", () => {
    const { c, searched } = collect();
    c.handle({ type: "response.output_item.done", item: { type: "web_search_call", action: { type: "search", query: "", sources: [{ url: "https://d.example" }] } } });
    c.handle(delta("x"));
    expect(searched).toEqual([]);
    expect(c.result().sources).toEqual([{ url: "https://d.example" }]);
  });

  it("ignores events it does not know and malformed X input", () => {
    const { c, searched } = collect();
    c.handle({ type: "response.reasoning_summary_text.delta", delta: "thinking" });
    c.handle({ type: "response.output_item.done", item: { type: "custom_tool_call", name: "x_keyword_search", input: "not json" } });
    c.handle({ type: "response.output_item.done", item: { type: "custom_tool_call", name: "code_execution", input: "{}" } });
    expect(searched).toEqual([]);
  });

  it("throws ProviderError on a failed response or an empty answer", () => {
    expect(() => collect().c.handle({ type: "response.failed", response: { error: { message: "boom" } } })).toThrow(ProviderError);
    expect(() => collect().c.result()).toThrow(/empty answer/);
  });
});

const agent: Agent = {
  id: "galaxy", name: "Galaxy researcher", role: "researcher", task: "Find Galaxy specs.", expectedOutput: "Specs",
  tools: ["web_search"], dependsOn: [],
};
const req = (extra: Partial<WorkRequest> = {}): WorkRequest => ({ agent, inputs: [], isWriter: false, attempt: 1, ...extra });

describe("worker prompts", () => {
  it("states the task, tools and search limit", () => {
    const p = workerSystemPrompt(req());
    expect(p).toContain("Your task: Find Galaxy specs.");
    expect(p).toContain("You can use web_search. Use at most 3 searches");
    expect(p).toMatch(/at most about 250 words/);
  });

  it("tells the agent today's date", () => {
    expect(workerSystemPrompt(req(), new Date("2026-12-18T12:00:00Z"))).toContain("Today is 2026-12-18.");
  });

  it("tells tool-less agents and the writer what they are", () => {
    const writer = { ...agent, role: "writer" as const, tools: [] };
    const p = workerSystemPrompt(req({ agent: writer, isWriter: true }));
    expect(p).toContain("You have no tools.");
    expect(p).toMatch(/final report for the user/);
  });

  it("wraps inputs as data with their sources", () => {
    const msg = workerUserMessage(req({ inputs: [{ agentId: "a", name: "Apple researcher", output: "Facts.", sources: [{ url: "https://a.example" }] }] }));
    expect(msg).toContain('<input from="Apple researcher">\nFacts.\nSources:\n- https://a.example\n</input>');
    expect(msg).toMatch(/Do your task now: Find Galaxy specs\.$/);
  });

  it("adds the conductor's note and the previous answer on a retry", () => {
    const msg = workerUserMessage(req({ attempt: 2, retry: { note: "Cite the battery test.", previousOutput: "Old facts." } }));
    expect(msg).toContain('sent you back to work again with this note:\n"""\nCite the battery test.\n"""');
    expect(msg).toContain('Your previous answer:\n"""\nOld facts.\n"""');
    expect(msg).toMatch(/not only the changes\.\n\nDo your task now: Find Galaxy specs\.$/);
    const failed = workerUserMessage(req({ attempt: 2, retry: { note: "Try again." } }));
    expect(failed).not.toContain("previous answer");
  });

  it("splits the input budget evenly and marks cuts", () => {
    const long = { agentId: "a", name: "A", output: "x".repeat(100), sources: [] };
    const short = { agentId: "b", name: "B", output: "short", sources: [] };
    const [a, b] = truncateInputs([long, short], 100);
    expect(a!.output).toBe(`${"x".repeat(50)}\n[truncated]`);
    expect(b!.output).toBe("short");
  });
});

describe("function calls", () => {
  it("collects the conductor's function calls next to its text", () => {
    const { c } = collect();
    c.handle({ type: "response.output_text.delta", delta: "Hmm " });
    c.handle({ type: "response.output_item.done", item: { type: "function_call", name: "send_back", arguments: '{"agents":[]}' } });
    expect(c.calls).toEqual([{ name: "send_back", arguments: '{"agents":[]}' }]);
    expect(c.textSoFar).toBe("Hmm");
  });
});

describe("usage", () => {
  it("reads cost and search counts from response.completed", () => {
    const { c } = collect();
    c.handle({ type: "response.completed", response: { usage: { cost_in_usd_ticks: 1065749500, server_side_tool_usage_details: { web_search_calls: 3, x_search_calls: 2 } } } });
    expect(c.usage!.searches).toBe(5);
    expect(c.usage!.costUsd).toBeCloseTo(0.1066, 4);
  });
});
