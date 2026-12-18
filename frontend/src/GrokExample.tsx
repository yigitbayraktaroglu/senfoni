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
    { id: "find_iphone", tools: [], operation: { name: "olostep_search", query: "iPhone 17 Pro specifications", urls: [] }, dependsOn: [] },
    { id: "galaxy_specs", tools: [], operation: { name: "olostep_crawl", query: "", urls: ["https://example.com/galaxy"] }, dependsOn: [] },
    { id: "check_pages", tools: [], operation: { name: "olostep_batch", query: "", urls: ["https://example.com/review-a", "https://example.com/review-b"] }, dependsOn: [] },
    { id: "iphone_specs", tools: [], operation: { name: "olostep_scrape", query: "", urls: [] }, dependsOn: ["find_iphone"] },
    { id: "spec_analyst", tools: ["x_search"], operation: null, dependsOn: ["iphone_specs", "galaxy_specs", "check_pages"] },
    { id: "guide_writer", tools: [], operation: null, dependsOn: ["spec_analyst"] },
  ],
};
const note = "Compare the battery test conditions across both reviews and cite them.";
const agents = [{ agentId: "spec_analyst", note }];
const review = [
  ...planning,
  { role: "assistant", content: JSON.stringify(plan) },
  { role: "user", content: '… <result agent="Spec analyst" id="spec_analyst" status="succeeded" attempt="1">One battery test …</result> …' },
];
const deliver = { type: "function", name: "deliver_report" };
const sendBack = { type: "function", name: "send_back" };

function worker(system: string, task: string, limit = 1200, tools: string[] = []) {
  return {
    model,
    input: [{ role: "system", content: system }, { role: "user", content: task }],
    ...(tools.length ? { tools: tools.map((type) => ({ type })) } : {}),
    max_output_tokens: limit,
    stream: true,
  };
}

function call(name: string, args: object) {
  return { type: "response.output_item.done", item: { type: "function_call", name, arguments: JSON.stringify(args) } };
}

const analyst = "You are the spec analyst. …";
const examples = [
  {
    actor: "Conductor · Plan",
    request: { model, input: planning, text: { format: { type: "json_schema", name: "senfoni_plan", schema: { type: "object" }, strict: true } }, max_output_tokens: 2000 },
    label: "Response · parsed output_text",
    response: plan,
  },
  {
    actor: "Direct execution · No Grok request",
    request: null,
    response: null,
  },
  {
    actor: "Spec analyst",
    request: worker(analyst, '<input from="iPhone specs">Display and camera …</input>\n<input from="Galaxy specs">Galaxy specs …</input>\n<input from="Phone reviews">Battery tests …</input>\nCompare both phones and check X.', 1200, ["x_search"]),
    response: { type: "response.output_text.delta", delta: "| Feature | iPhone 17 Pro | Galaxy S26 Ultra |\n| --- | --- | --- |\n| Zoom | 5× | 10× |" },
  },
  {
    actor: "Guide writer",
    request: worker("You are the guide writer. …", '<input from="Spec analyst">| Feature | …</input>\nWrite the buying guide.', 2500),
    response: { type: "response.output_text.delta", delta: "# Phone buying guide\n\n## Battery life\n\nThe **Galaxy S26 Ultra** lasted longer in the first test." },
  },
  {
    actor: "Same conductor · Original goal and plan + agent results",
    request: { model, input: review, tools: [deliver, sendBack], max_output_tokens: 2500, stream: true },
    response: call("send_back", { agents }),
  },
  {
    actor: "Analyst · Second attempt",
    request: worker(analyst, `The conductor sent you back to work again with this note:\n${note}\nYour previous answer:\nOne battery test …`, 1200, ["x_search"]),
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

const iphone = "https://example.com/iphone";
const galaxy = "https://example.com/galaxy";
export const operations = [
  {
    actor: "Search", path: "searches", note: "The iPhone researcher looks for a spec sheet.",
    request: { query: "iPhone 17 Pro specifications", limit: 5 },
    response: { result: { links: [{ url: iphone, title: "iPhone specs", description: "Display and camera specs…" }] } },
  },
  {
    actor: "Scrape", path: "scrapes", note: "The scheduler reads the first Search result and passes its Markdown to the analyst.",
    request: { url_to_scrape: iphone, formats: ["markdown"] },
    response: { result: { markdown_content: "# iPhone 17 Pro\n\n**Zoom** · 5×" } },
  },
  {
    actor: "Crawl", path: "crawls", note: "The Galaxy researcher explores one site. Senfoni polls the job and retrieves each page.",
    request: { start_url: galaxy, max_pages: 3, max_depth: 1, include_external: false, include_subdomain: false, scrape_options: { formats: ["markdown"] } },
    response: { id: "demo_crawl", status: "pending" },
  },
  {
    actor: "Batch", path: "batches", note: "Olostep reads two known review pages. Senfoni polls the job and retrieves both results.",
    request: { items: [{ url: "https://example.com/review-a", custom_id: "0" }, { url: "https://example.com/review-b", custom_id: "1" }] },
    response: { id: "demo_batch", status: "pending" },
  },
];

export function GrokExample({ step, olostep }: { step: number; olostep: boolean }) {
  const operation = olostep ? operations[step] : undefined;
  const example = operation ?? examples[step]!;
  const provider = olostep ? "Olostep" : "Grok";
  if (!example.response) {
    return (
      <div className="grok-example">
        <strong>2 / 7 · Direct execution</strong>
        <p>Senfoni sends the planned requests straight to Olostep. Open the Olostep API tab to see each request and response.</p>
        <p>The next Grok call goes to the analyst when the evidence is ready.</p>
      </div>
    );
  }
  const preview = "delta" in example.response ? example.response.delta :
    operation && "result" in operation.response && operation.response.result?.markdown_content;
  return (
    <div className="grok-example" data-provider={provider.toLowerCase()} key={provider + step}>
      <strong>{step + 1} / {olostep ? operations.length : examples.length} · {example.actor}</strong>
      {operation && <div>{operation.note}</div>}
      <div>POST {operation ? "https://api.olostep.com/v1/" + operation.path : "https://api.x.ai/v1/responses"}</div>
      <div className="grok-pair">
        <div>
          <b>Request</b>
          <div className="grok-content" tabIndex={0} aria-label={provider + " request"}>
            <pre>{JSON.stringify(example.request, null, 2)}</pre>
          </div>
        </div>
        <div>
          <b>{"label" in example && example.label || (olostep ? "Response" : "Response · stream excerpts")}</b>
          <div className="grok-content" tabIndex={0} aria-label={provider + " response"}>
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
