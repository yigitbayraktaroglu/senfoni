/**
 * Phase 0 smoke tests against the live Grok API.
 *   1. Planner: one structured-output call returns JSON that matches a small plan schema.
 *   2. Worker: one streamed call with web_search and x_search, reporting which stream
 *      events show searches, when they arrive and how long the call takes.
 * Run with: npm run smoke  (reads backend/.env). Prints to the console only.
 */
import OpenAI from "openai";

const apiKey = process.env.XAI_API_KEY?.trim();
const model = process.env.GROK_MODEL?.trim();
if (!apiKey || !model) {
  console.error("Set XAI_API_KEY and GROK_MODEL in backend/.env first.");
  process.exit(1);
}

const client = new OpenAI({ apiKey, baseURL: "https://api.x.ai/v1" });
const only = process.argv[2]; // optional: "plan" or "work"

const planSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "finalAgentId", "agents"],
  properties: {
    name: { type: "string" },
    finalAgentId: { type: "string" },
    agents: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "role", "task", "tools", "dependsOn"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          role: { type: "string", enum: ["researcher", "analyst", "critic", "writer"] },
          task: { type: "string" },
          tools: { type: "array", items: { type: "string", enum: ["web_search", "x_search"] } },
          dependsOn: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

async function smokePlan() {
  console.log("\n== 1. Planner (structured output) ==");
  const t0 = performance.now();
  const res = await client.responses.create(
    {
      model: model!,
      input: [
        {
          role: "system",
          content:
            "You plan a small team of 2-4 AI agents for a goal. Independent research agents have no dependencies; " +
            "one final writer agent depends on them. Tools: web_search (web facts), x_search (posts on X).",
        },
        { role: "user", content: "Goal: Compare the iPhone 17 Pro and Galaxy S26 Ultra and write a buying guide." },
      ],
      text: { format: { type: "json_schema", name: "plan", schema: planSchema, strict: true } },
    },
    { signal: AbortSignal.timeout(45_000) },
  );
  const ms = Math.round(performance.now() - t0);
  const plan = JSON.parse(res.output_text);
  console.log(`OK in ${ms} ms, ${plan.agents.length} agents, final: ${plan.finalAgentId}`);
  for (const a of plan.agents) {
    console.log(`  - ${a.id} [${a.role}] tools=${JSON.stringify(a.tools)} dependsOn=${JSON.stringify(a.dependsOn)}`);
  }
  console.log("usage:", JSON.stringify(res.usage));
}

async function smokeWork() {
  console.log("\n== 2. Worker (streamed, web_search + x_search) ==");
  const t0 = performance.now();
  const since = () => `${Math.round(performance.now() - t0)} ms`;
  const counts = new Map<string, number>();
  let firstText: string | null = null;
  let finalResponse: any = null;

  const stream = await client.responses.create(
    {
      model: model!,
      input: [
        { role: "system", content: "You are a research agent. Be concise. Cite sources." },
        {
          role: "user",
          content:
            "Find the launch price of the Galaxy S26 Ultra and summarize what people on X say about its battery. " +
            "Use web_search and x_search. Answer in at most 5 bullet points.",
        },
      ],
      // The SDK types may not know x_search; the API accepts it.
      tools: [{ type: "web_search" }, { type: "x_search" }] as any,
      stream: true,
    },
    { signal: AbortSignal.timeout(90_000) },
  );

  for await (const event of stream as AsyncIterable<any>) {
    counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
    if (event.type === "response.output_text.delta") {
      firstText ??= since();
      continue;
    }
    // Print every non-delta event once per type in full detail, and searches always.
    const isSearch = /search|tool|call/i.test(event.type) || /search|call/i.test(event.item?.type ?? "");
    if (isSearch || counts.get(event.type) === 1) {
      const { type, sequence_number, ...rest } = event;
      console.log(`[${since()}] ${type}`, JSON.stringify(rest).slice(0, 400));
    }
    if (event.type === "response.completed") finalResponse = event.response;
  }

  console.log(`\nfirst text delta at ${firstText}, done at ${since()}`);
  console.log("event counts:", Object.fromEntries(counts));
  if (finalResponse) {
    console.log("output item types:", finalResponse.output.map((o: any) => o.type));
    const message = finalResponse.output.find((o: any) => o.type === "message");
    const annotations = message?.content?.flatMap((c: any) => c.annotations ?? []) ?? [];
    console.log(`annotations: ${annotations.length}`, JSON.stringify(annotations.slice(0, 3)));
    console.log("citations field:", JSON.stringify(finalResponse.citations ?? null)?.slice(0, 300));
    console.log("usage:", JSON.stringify(finalResponse.usage));
    console.log("\n--- answer ---\n" + (message?.content?.map((c: any) => c.text).join("") ?? ""));
  }
}

try {
  if (!only || only === "plan") await smokePlan();
  if (!only || only === "work") await smokeWork();
} catch (err: any) {
  console.error("\nSmoke test failed:", err?.status ?? "", err?.message ?? err);
  process.exit(1);
}
