import OpenAI from "openai";
import { z } from "zod";
import { AgentSchema, OperationSchema, PLAN_LIMITS, PlanSchema, SendBackNoteSchema } from "../../shared/schemas";
import type { Config } from "./config";
import { createOlostepExecutor, MAX_PAGES, MAX_QUERY_LENGTH } from "./olostep";
import { StreamCollector } from "./grokStream";
import { workerSystemPrompt, workerUserMessage } from "./prompts";
import { ProviderError, type CloseRequest, type CloseResult, type Provider } from "./provider";

const nativeAgent = AgentSchema.omit({ operation: true });
// Constrain whole nodes so a search cannot inherit a read's URLs or dependencies.
const empty = z.array(z.string()).max(0);
const direct = AgentSchema.extend({ role: z.literal("researcher"), tools: empty, dependsOn: empty });
const read = OperationSchema.extend({ query: z.literal("") });
const mixedAgent = z.union([
  nativeAgent.extend({ operation: z.null() }),
  direct.extend({
    operation: OperationSchema.extend({
      name: z.literal("olostep_search"),
      query: z.string().min(1).max(MAX_QUERY_LENGTH).regex(/\S/),
      urls: empty,
    }),
  }),
  direct.extend({
    operation: read.extend({ name: z.enum(["olostep_scrape", "olostep_crawl"]), urls: z.array(z.string()).length(1) }),
  }),
  direct.extend({
    operation: read.extend({ name: z.literal("olostep_batch"), urls: z.array(z.string()).min(2).max(MAX_PAGES) }),
  }),
  direct.extend({
    dependsOn: z.array(z.string()).length(1),
    operation: read.extend({ name: z.enum(["olostep_scrape", "olostep_crawl", "olostep_batch"]), urls: empty }),
  }),
]);

export function createGrokProvider(config: Config): Provider {
  const client = new OpenAI({ apiKey: config.xaiApiKey, baseURL: "https://api.x.ai/v1", maxRetries: 1 });
  const model = config.grokModel!;
  const key = config.olostepApiKey;
  const plannerSchema = PlanSchema.extend({
    agents: z.array(key ? mixedAgent : nativeAgent).min(PLAN_LIMITS.minAgents).max(PLAN_LIMITS.maxAgents),
  });
  const { $schema, ...PLAN_JSON_SCHEMA } = z.toJSONSchema(plannerSchema) as Record<string, unknown>;

  return {
    mode: "grok",
    olostep: key ? createOlostepExecutor(key) : undefined,
    async draftPlan(messages, signal) {
      try {
        const res = await client.responses.create(
          {
            model,
            input: messages,
            text: { format: { type: "json_schema", name: "senfoni_plan", schema: PLAN_JSON_SCHEMA, strict: true } },
            max_output_tokens: 2000,
          },
          { signal },
        );
        if (!res.output_text) throw new ProviderError("Grok returned an empty plan.");
        return res.output_text;
      } catch (err) {
        if (signal.aborted || err instanceof ProviderError) throw err;
        throw toProviderError(err);
      }
    },
    async work(req, signal, emit) {
      if (req.agent.operation) throw new ProviderError("Direct operations cannot run as Grok workers.");
      const collector = new StreamCollector(emit);
      const tools = req.agent.tools.map((type) => ({ type }));
      try {
        const t0 = performance.now();
        const stream = await client.responses.create({
          model,
          input: [
            { role: "system", content: workerSystemPrompt(req) },
            { role: "user", content: workerUserMessage(req) },
          ],
          // The OpenAI SDK types do not include xAI's x_search.
          ...(tools.length ? { tools: tools as OpenAI.Responses.Tool[] } : {}),
          max_output_tokens: req.isWriter ? 2500 : 1200,
          stream: true,
        }, { signal });
        for await (const event of stream) collector.handle(event);
        logUsage(`agent ${req.agent.id}`, t0, collector);
        return collector.result();
      } catch (err) {
        if (signal.aborted || err instanceof ProviderError) throw err;
        throw toProviderError(err);
      }
    },
    async close(req, signal, emit) {
      let streamed = false;
      const collector = new StreamCollector({
        searched: () => {},
        delta: (text) => {
          streamed = true;
          emit.delta(text);
        },
      });
      try {
        const tools = closingTools(req);
        const stream = await client.responses.create(
          {
            model,
            input: req.messages,
            ...(tools.length ? { tools: tools as any } : {}),
            max_output_tokens: req.plan.answerForm === "report" ? 2500 : 1500,
            stream: true,
          },
          { signal },
        );
        const t0 = performance.now();
        for await (const event of stream) collector.handle(event);
        logUsage(`conductor round ${req.round}`, t0, collector);
        const call = collector.calls[0];
        if (call) {
          if (streamed) emit.discard();
          return parseCall(call);
        }
        const text = collector.textSoFar;
        if (!text) throw new ProviderError("The conductor returned an empty answer.");
        return { kind: "answer", text };
      } catch (err) {
        if (signal.aborted || err instanceof ProviderError) throw err;
        throw toProviderError(err);
      }
    },
  };
}

/** Function tools for the conductor's closing turn; only the ones it may use now. */
function closingTools(req: CloseRequest): object[] {
  const tools: object[] = [];
  if (req.canDeliver) {
    tools.push({
      type: "function",
      name: "deliver_report",
      description: "Deliver the writer's report to the user exactly as it is. Use it when the report answers the goal well.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    });
  }
  if (req.canSendBack) {
    tools.push({
      type: "function",
      name: "send_back",
      description:
        "Run agents again because their result is wrong, incomplete or failed. Each note says exactly what to fix. The agents that depend on them run again too.",
      parameters: {
        type: "object",
        properties: {
          agents: {
            type: "array",
            items: {
              type: "object",
              properties: {
                agentId: { type: "string", enum: req.plan.agents.map((a) => a.id) },
                note: { type: "string", description: "What this agent must fix or add, 1-2 sentences" },
              },
              required: ["agentId", "note"],
              additionalProperties: false,
            },
          },
        },
        required: ["agents"],
        additionalProperties: false,
      },
    });
  }
  return tools;
}

const SendBackArgsSchema = z.object({ agents: z.array(SendBackNoteSchema) });

function parseCall(call: { name: string; arguments: string }): CloseResult {
  if (call.name === "deliver_report") return { kind: "deliver" };
  if (call.name === "send_back") {
    let args: unknown;
    try {
      args = JSON.parse(call.arguments);
    } catch {
      throw new ProviderError("The conductor sent agents back with arguments that are not JSON.");
    }
    const parsed = SendBackArgsSchema.safeParse(args);
    if (!parsed.success) throw new ProviderError("The conductor sent agents back without valid notes.");
    return { kind: "send_back", notes: parsed.data.agents };
  }
  throw new ProviderError(`The conductor called an unknown tool "${call.name}".`);
}

function logUsage(label: string, t0: number, collector: StreamCollector): void {
  const { costUsd, searches } = collector.usage ?? {};
  console.log(
    `[${label}] ${((performance.now() - t0) / 1000).toFixed(1)} s, ` +
      `${costUsd === undefined ? "cost n/a" : `$${costUsd.toFixed(3)}`}, ${searches ?? "?"} Grok searches`,
  );
}

/** Keeps the status code but never the raw provider response. */
function toProviderError(err: unknown): ProviderError {
  if (err instanceof OpenAI.APIError) {
    const status = err.status ?? "network";
    console.error(`Grok API error (${status}): ${err.message}`);
    return new ProviderError(`The Grok API request failed (${status}).`);
  }
  console.error("Grok request failed:", err);
  return new ProviderError("The Grok API request failed.");
}
