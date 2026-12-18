import { MarkdownText } from "./MarkdownText";

export const goal = "Write a buying guide comparing the iPhone 17 Pro and Galaxy S26 Ultra.";

// Synthetic excerpts. Keep the conductor history shared, as in conductorConversation and closingTurn.
const model = "grok-4.20-non-reasoning";
const planning = [
  { role: "system", content: "You are the conductor of Senfoni. …" },
  { role: "user", content: `Goal:\n"""\n${goal}\n"""` },
];
const plan = {
  name: "Phone buying guide",
  answerForm: "report",
  agents: [
    { id: "iphone_specs", tools: ["web_search"], dependsOn: [] },
    { id: "galaxy_specs", tools: ["web_search"], dependsOn: [] },
    { id: "owner_sentiment", tools: ["x_search"], dependsOn: [] },
    { id: "spec_analyst", tools: [], dependsOn: ["iphone_specs", "galaxy_specs"] },
    { id: "guide_writer", tools: [], dependsOn: ["spec_analyst", "owner_sentiment"] },
  ],
};
const note = "Check the battery figure against a second test and cite it.";
const agents = [{ agentId: "iphone_specs", note }];
const review = [
  ...planning,
  { role: "assistant", content: JSON.stringify(plan) },
  { role: "user", content: '… <result agent="iPhone researcher" id="iphone_specs" status="succeeded" attempt="1">One battery test …</result> …' },
];
const deliver = { type: "function", name: "deliver_report" };
const sendBack = { type: "function", name: "send_back" };

function worker(system: string, task: string, limit = 1200, search = false) {
  return {
    model,
    input: [{ role: "system", content: system }, { role: "user", content: task }],
    ...(search ? { tools: [{ type: "web_search" }] } : {}),
    max_output_tokens: limit,
    stream: true,
  };
}

function call(name: string, args: object) {
  return { type: "response.output_item.done", item: { type: "function_call", name, arguments: JSON.stringify(args) } };
}

const researcher = "You are the iPhone researcher. …";
const examples = [
  {
    actor: "Conductor · Plan",
    request: { model, input: planning, text: { format: { type: "json_schema", name: "senfoni_plan", schema: { type: "object" }, strict: true } }, max_output_tokens: 2000 },
    label: "Response · parsed output_text",
    response: plan,
  },
  {
    actor: "iPhone researcher · One of three parallel calls",
    request: worker(researcher, "Collect specs for the iPhone 17 Pro. …", 1200, true),
    response: [
      { type: "response.output_item.done", item: { type: "web_search_call", action: { query: "iPhone 17 Pro battery test", sources: [{ url: "https://example.org/test-a" }] } } },
      { type: "response.output_text.delta", delta: "One battery test …" },
    ],
  },
  {
    actor: "Spec analyst",
    request: worker("You are the spec analyst. …", '<input from="iPhone researcher">One battery test …</input>\n<input from="Galaxy researcher">Galaxy specs …</input>\nCompare both phones.'),
    response: { type: "response.output_text.delta", delta: "| Feature | iPhone 17 Pro | Galaxy S26 Ultra |\n| --- | --- | --- |\n| Zoom | 5× | 10× |" },
  },
  {
    actor: "Guide writer",
    request: worker("You are the guide writer. …", '<input from="Spec analyst">| Feature | …</input>\n<input from="Sentiment scout">Owners report …</input>\nWrite the buying guide.', 2500),
    response: { type: "response.output_text.delta", delta: "# Phone buying guide\n\n## Battery life\n\nThe **Galaxy S26 Ultra** lasted longer in the first test." },
  },
  {
    actor: "Same conductor · Original goal and plan + agent results",
    request: { model, input: review, tools: [deliver, sendBack], max_output_tokens: 2500, stream: true },
    response: call("send_back", { agents }),
  },
  {
    actor: "iPhone researcher · Second attempt",
    request: worker(researcher, `The conductor sent you back to work again with this note:\n${note}\nYour previous answer:\nOne battery test …`, 1200, true),
    response: { type: "response.output_text.delta", delta: "Two independent tests used different screen brightness settings …" },
  },
  {
    actor: "Same conductor · Previous review + revised results",
    request: {
      model,
      input: [
        ...review,
        { role: "assistant", content: `send_back(${JSON.stringify(agents)})` },
        { role: "user", content: '… <result agent="Guide writer" id="guide_writer" status="succeeded" attempt="2"># Phone buying guide …</result> …' },
      ],
      tools: [deliver], max_output_tokens: 2500, stream: true,
    },
    response: call("deliver_report", {}),
  },
];

export function GrokExample({ step }: { step: number }) {
  const example = examples[step]!;
  const preview = "delta" in example.response ? example.response.delta : undefined;
  return (
    <div className="grok-example" key={step}>
      <strong>{step + 1} / {examples.length} · {example.actor}</strong>
      <div>POST https://api.x.ai/v1/responses</div>
      <div className="grok-pair">
        <div>
          <b>Request</b>
          <div className="grok-content" tabIndex={0} aria-label="Grok request">
            <pre>{JSON.stringify(example.request, null, 2)}</pre>
          </div>
        </div>
        <div>
          <b>{example.label ?? "Response · stream excerpts"}</b>
          <div className="grok-content" tabIndex={0} aria-label="Grok response">
            <pre>{JSON.stringify(example.response, null, 2)}</pre>
            {preview && (
              <>
                <b>Rendered output</b>
                <MarkdownText text={preview} />
              </>
            )}
          </div>
        </div>
      </div>
      <small>Synthetic examples. Prompts, schemas and outputs are shortened.</small>
    </div>
  );
}
