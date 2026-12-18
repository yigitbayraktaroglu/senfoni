import OpenAI from "openai";
import { z } from "zod";
import { PlanSchema } from "../../shared/schemas";
import type { Config } from "./config";
import { StreamCollector } from "./grokStream";
import { workerSystemPrompt, workerUserMessage } from "./prompts";
import { ProviderError, type Provider } from "./provider";

const { $schema: _ignored, ...PLAN_JSON_SCHEMA } = z.toJSONSchema(PlanSchema) as Record<string, unknown>;

export function createGrokProvider(config: Config): Provider {
  const client = new OpenAI({ apiKey: config.xaiApiKey, baseURL: "https://api.x.ai/v1", maxRetries: 1 });
  const model = config.grokModel!;

  return {
    mode: "grok",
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
      const collector = new StreamCollector(emit);
      try {
        const stream = await client.responses.create(
          {
            model,
            input: [
              { role: "system", content: workerSystemPrompt(req) },
              { role: "user", content: workerUserMessage(req) },
            ],
            // Only the agent's own tools; no tools field at all when it has none.
            // The SDK types do not know x_search, so the tool objects are cast.
            ...(req.agent.tools.length ? { tools: req.agent.tools.map((type) => ({ type })) as any } : {}),
            max_output_tokens: req.isFinal ? 2500 : 1200,
            stream: true,
          },
          { signal },
        );
        const t0 = performance.now();
        for await (const event of stream) collector.handle(event);
        const result = collector.result();
        const { costUsd, searches } = collector.usage ?? {};
        console.log(
          `[agent ${req.agent.id}] ${((performance.now() - t0) / 1000).toFixed(1)} s, ` +
            `${costUsd === undefined ? "cost n/a" : `$${costUsd.toFixed(3)}`}, ${searches ?? "?"} searches`,
        );
        return result;
      } catch (err) {
        if (signal.aborted || err instanceof ProviderError) throw err;
        throw toProviderError(err);
      }
    },
  };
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
