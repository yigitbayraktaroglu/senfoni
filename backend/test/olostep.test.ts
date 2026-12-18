import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { createGrokProvider } from "../src/grok";
import { createOlostepExecutor, executeDirect } from "../src/olostep";
import { validatePlan } from "../src/validate";
import { executeRun } from "../src/scheduler";
import { RunStore } from "../src/store";
import { plannerSystemPrompt } from "../src/prompts";
import type { WorkRequest } from "../src/provider";
import type { Plan, Operation } from "../../shared/schemas";

const url = "https://example.com/specs";
const other = "https://example.com/review";
const request: WorkRequest = {
  agent: { id: "a", name: "Reader", role: "researcher", task: "Read.", tools: [], operation: { name: "olostep_scrape", query: "", urls: [url] }, expectedOutput: "Facts", dependsOn: [] },
  inputs: [], isWriter: false, attempt: 1,
};
const config = loadConfig({ PROVIDER_MODE: "grok", XAI_API_KEY: "test", GROK_MODEL: "demo", OLOSTEP_API_KEY: "fixture" });
const signal = new AbortController().signal;
const execute = createOlostepExecutor("fixture");
const run = (name: Operation["name"], args: { query?: string; url?: string; urls?: string[] }) =>
  execute({ name, query: args.query ?? "", urls: args.urls ?? (args.url ? [args.url] : []) }, signal);
function mockHttp(...responses: Response[]) {
  const mock = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("Unexpected request");
    return next;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function stream(...events: object[]) {
  const all = [...events, { type: "response.completed", response: { id: "resp_test" } }];
  return new Response(all.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
const text = (delta: string) => ({ type: "response.output_text.delta", delta });

afterEach(() => vi.unstubAllGlobals());

describe("Olostep", () => {
  it.each([true, false])("bounds the team in Grok's outgoing schema with Olostep enabled=%s", async (enabled) => {
    const http = mockHttp(Response.json({ object: "response", output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }] }));
    const provider = createGrokProvider({ ...config, olostepApiKey: enabled ? "fixture" : undefined });
    await provider.draftPlan([], signal);
    const { format } = JSON.parse(String(http.mock.calls[0]![1].body)).text;
    expect(format.strict).toBe(true);
    expect(format.schema.properties.agents).toMatchObject({ minItems: 1, maxItems: 6 });
    if (enabled) {
      const operation = format.schema.properties.agents.items.properties.operation;
      const node = operation.anyOf.find((n: any) => n.type === "object");
      expect(operation.anyOf).toContainEqual({ type: "null" });
      expect(node.properties.name.enum).toContain("olostep_search");
      expect(node.properties.query).toMatchObject({ maxLength: 400 });
      expect(node.properties.urls).toMatchObject({ maxItems: 3 });
    }
  });

  it("disables live tools in the prompt, schema and run API without a key", async () => {
    expect(plannerSystemPrompt()).not.toContain("olostep");
    expect(plannerSystemPrompt(new Date(), true)).toContain("olostep_crawl");
    const http = mockHttp(Response.json({ object: "response", output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }] }));
    const provider = createGrokProvider({ ...config, olostepApiKey: undefined });
    await provider.draftPlan([], signal);
    expect(http.mock.calls[0]![1].body).not.toContain("olostep");
    const app = createApp({ provider });
    const res = await app.request("/api/runs", { method: "POST", body: JSON.stringify({
      goal: "Read", plan: { name: "demo", answerForm: "answer", agents: [request.agent] },
    }) });
    expect(res.status).toBe(422);
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("runs search → scrape directly and gives the evidence to a Grok analyst before review", async () => {
    const http = mockHttp(
      Response.json({ result: { links: [{ url, title: "Test", description: "Facts" }] } }),
      Response.json({ result: { markdown_content: "Measured result" } }),
      stream(text("Comparison")), stream(text("Final answer")),
    );
    const provider = createGrokProvider(config);
    const plan: Plan = { name: "test", answerForm: "answer", agents: [
      { ...request.agent, id: "find", operation: { name: "olostep_search", query: "phone facts", urls: [] } },
      { ...request.agent, id: "read", dependsOn: ["find"], operation: { name: "olostep_scrape", query: "", urls: [] } },
      { ...request.agent, id: "compare", role: "analyst", operation: null, dependsOn: ["read"] },
    ] };
    expect(validatePlan(plan, true).ok).toBe(true);
    const run = new RunStore().create(plan, "grok", "Compare");
    await executeRun(run, provider, { writeReport: async (_, result) => result.text });
    expect(run.state.status).toBe("succeeded");
    expect(run.report).toBe("Final answer");
    expect(run.state.toolCounts.olostep).toBe(2);
    expect(http.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      "https://api.olostep.com/v1/searches", "https://api.olostep.com/v1/scrapes",
      "https://api.x.ai/v1/responses", "https://api.x.ai/v1/responses",
    ]);
    expect(JSON.parse(String(http.mock.calls[1]![1].body))).toEqual({ url_to_scrape: url, formats: ["markdown"] });
    const analyst = JSON.parse(String(http.mock.calls[2]![1].body));
    expect(analyst.tools).toBeUndefined();
    expect(analyst.input[1].content).toContain("Measured result");
    expect(analyst.input[1].content).toContain(url);
  });

  it("fails a direct node on an HTTP error and skips the analyst without a Grok worker call", async () => {
    const http = mockHttp(Response.json({}, { status: 429 }), stream(text("No evidence")));
    const provider = createGrokProvider(config);
    const plan: Plan = { name: "test", answerForm: "answer", agents: [
      request.agent, { ...request.agent, id: "b", operation: null, role: "analyst", dependsOn: ["a"] },
    ] };
    const run = new RunStore().create(plan, "grok", "Read");
    await executeRun(run, provider, { writeReport: async (_, result) => result.text });
    expect(run.state.agents.a?.status).toBe("failed");
    expect(run.state.agents.b?.status).toBe("skipped");
    expect(run.state.agents.a?.searches[0]?.issue).toContain("429");
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("rejects ambiguous execution paths and invalid input bindings at planning time", () => {
    for (const change of [
      { tools: ["web_search"] }, { role: "analyst" }, { operation: { ...request.agent.operation, urls: [] } },
      { operation: { ...request.agent.operation, query: "unexpected" } }, { tools: ["olostep_scrape"], operation: null },
      { operation: { ...request.agent.operation, urls: [] }, dependsOn: ["b"] },
    ]) {
      const plan = { name: "demo", answerForm: "answer", agents: [
        { ...request.agent, ...change }, { ...request.agent, id: "b", operation: null },
      ] };
      expect(validatePlan(plan, true).ok).toBe(false);
    }
  });

  it("bounds retrieved text and keeps its source", async () => {
    mockHttp(Response.json({ result: { markdown_content: "x".repeat(12_000) } }));
    const result = await execute(request.agent.operation!, signal);
    expect(result.results[0]!.text).toHaveLength(9000);
    expect(result.results[0]!.url).toBe(url);
  });

  it("keeps automatic choice for native tools alone", async () => {
    const http = mockHttp(stream(text("Answer")));
    const native: WorkRequest = { ...request, agent: { ...request.agent, operation: null, tools: ["web_search"] } };
    await createGrokProvider(config).work(native, signal, { searched() {}, delta() {} });
    expect(JSON.parse(String(http.mock.calls[0]![1].body)).tool_choice).toBeUndefined();
  });

  it("filters search results and never forwards arbitrary parameters", async () => {
    const http = mockHttp(Response.json({ result: { links: [{ url, description: "Facts" }, { url: "javascript:alert(1)" }] } }));
    const result = await run("olostep_search", { query: "phone facts" });
    expect(result.results).toEqual([{ url, text: "Facts" }]);
    expect(JSON.parse(String(http.mock.calls[0]![1].body))).toEqual({ query: "phone facts", limit: 5 });
  });

  it("retrieves a completed batch and keeps successful pages if another fails", async () => {
    const http = mockHttp(Response.json({ id: "b-1", status: "completed" }),
      Response.json({ items: [{ url, retrieve_id: "r1" }, { url: other, retrieve_id: "r2" }] }),
      Response.json({ markdown_content: "Evidence" }), Response.json({}, { status: 404 }));
    const observation = await run("olostep_batch", { urls: [url, other] });
    expect(observation).toMatchObject({ results: [{ url, text: "Evidence" }], error: "Partial results." });
    expect(http.mock.calls[1]![0]).toContain("batches/b-1/items");
  });

  it("polls a crawl before reading its pages", async () => {
    const http = mockHttp(Response.json({ id: "site" }), Response.json({ status: "completed" }),
      Response.json({ pages: [{ url, retrieve_id: "r" }] }), Response.json({ markdown_content: "# Specs" }));
    expect((await run("olostep_crawl", { url })).results[0]?.text).toBe("# Specs");
    expect(JSON.parse(String(http.mock.calls[0]![1].body))).toMatchObject({ start_url: url, max_pages: 3, include_external: false });
    expect(http.mock.calls[2]![0]).toContain("crawls/site/pages");
  });

  it("refuses private URLs, extra options, invalid batches and exhausted budgets without requests", async () => {
    const http = mockHttp();
    for (const bad of ["http://localhost", "https://127.0.0.1", "file:///etc", "https://user:pass@example.com"]) {
      expect((await run("olostep_scrape", { url: bad })).error).toBeTruthy();
    }
    expect(validatePlan({ name: "test", answerForm: "answer", agents: [
      { ...request.agent, operation: { name: "olostep_crawl", urls: [url], query: "", max_pages: 200 } },
    ] }, true).ok).toBe(false);
    expect((await run("olostep_batch", { urls: [url, url] })).error).toBeTruthy();
    const emit = { searched: vi.fn(), delta: vi.fn() };
    await expect(executeDirect(request.agent.operation!, [], execute, () => false, signal, emit)).rejects.toThrow(/budget/);
    await expect(execute(request.agent.operation!, AbortSignal.abort())).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
  });
});
