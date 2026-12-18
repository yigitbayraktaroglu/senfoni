# Senfoni

**Watch a team of AI agents research, revise and deliver an answer on a live orchestral stage.**

Give Senfoni a goal. A Grok conductor chooses the team, assigns tools and decides which tasks depend on others. A TypeScript scheduler runs independent agents in parallel. The **same conductor** reviews the evidence, can ask for specific corrections, and either answers you directly or delivers a Markdown report.

**[Try the live demo](https://yigitbayraktaroglu.github.io/senfoni/)** · [Run the demo](#run-the-demo) · [Test prompts](#test-prompts) · [Follow a revision](#what-happens-when-one-source-is-weak) · [Architecture](docs/architecture.md) · [API and verification](docs/verification.md) · [Use live Grok](#use-live-grok)

![Senfoni showing a five-agent buying guide plan. Three front-row researchers feed an analyst and a writer. The selected researcher's tools and dependencies appear on the right.](docs/stage.png)

*The built-in synthetic plan before execution. Select a musician to inspect its task, searches, sources and output.*

## Run the demo

Use **Node.js 22.12+ on the 22.x line or Node.js 24** and npm. A fresh clone uses synthetic data and needs no API key. After installation, the demo runs locally without calling a model.

```bash
git clone https://github.com/yigitbayraktaroglu/senfoni.git
cd senfoni
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173) and check for the **fixture** badge. If you already have live credentials configured, start with `PROVIDER_MODE=fixture npm run dev` in a POSIX shell.

1. Paste **Compare the iPhone 17 Pro and Galaxy S26 Ultra and write a buying guide. Retry.**
2. Click **Generate** to inspect the five-agent plan. Click **Perform** and watch three researchers start together.
3. Select **Conductor** during review. Look for its note about the battery test, then watch which agents get a second attempt.
4. Open **Download report** to inspect the Markdown, collected sources and authorship. The fixture labels its data as synthetic.

**Static demo.** The [live demo](https://yigitbayraktaroglu.github.io/senfoni/) runs in your browser with synthetic data and no API keys. Pick one of the fixture goals from the list. `npm run build:demo` bundles the backend into the page with the fixture provider, so the same planner, scheduler and event stream run in the browser with no server. The [Pages workflow](.github/workflows/pages.yml) publishes it to GitHub Pages on every push to `main`. Try it locally with `npm run build:demo && npm run preview:demo`.

For a presentation, open **How it works**. Use **←** and **→** to advance through seven steps. **Grok API** shows shortened request and response examples for each step. **Olostep API** has four examples you can browse separately. The walkthrough is independent of the current run.

## What happens when one source is weak?

In the demo, the iPhone researcher cites a single battery test. The conductor asks it to check a second source. A new measurement could change the analyst’s comparison and the writer’s recommendation. It has no bearing on the Galaxy specs or the owner feedback on X.

```mermaid
flowchart LR
    I["iPhone researcher"] --> A["Spec analyst"]
    G["Galaxy researcher"] --> A
    A --> W["Guide writer"]
    X["Owner sentiment on X"] --> W
    W --> C["Conductor"]
    C -. "Check a second test" .-> I
    C --> R["Markdown report"]
    classDef repeat fill:#422c16,color:#fff1dc,stroke:#e4a04a,stroke-width:2px
    class I,A,W repeat
```

**Three agents repeat. Two keep their results.** The highlighted tasks form the affected branch. The dotted feedback arrow starts a new execution round. The underlying task graph stays acyclic.

The [fixture provider](backend/src/fixture.ts) scripts this decision so anyone can reproduce it. In live mode, Grok decides whether to request a revision. Both modes use the same [graph validator](backend/src/validate.ts), [scheduler](backend/src/scheduler.ts), event stream and [report writer](backend/src/report.ts).

## Test prompts

Paste one prompt into the goal field, click **Generate** to inspect the plan, then **Perform** to run it.

### Fixture mode · no keys required

| Goal in fixture mode | What to look for |
| --- | --- |
| `Which phone has better battery life?` | The conductor streams a direct answer. There is no writer. |
| `Which phone lasts longer? Retry.` | Only the iPhone researcher repeats. The conductor answers after the second review. |
| `Write a phone buying guide.` | Three researchers, one analyst and one writer finish without a revision. |
| `Write a phone buying guide. Retry.` | The conductor requests better evidence after a successful first pass. |
| `Olostep guide` | Four separate Olostep tasks feed a Grok analyst and writer. Search supplies the first link to Scrape. All calls are simulated. |
| `Olostep guide retry` | The analyst and writer repeat. The Olostep counter stays at four because the evidence is reused. |
| `Write a phone buying guide. Fail.` | The X search fails, the writer is skipped, and the conductor recovers the blocked branch. |

Fixture mode selects from [fixed phone scenarios](backend/fixtures/) using keywords. Use live mode for arbitrary goals.

### Live mode · usage charges may apply

[Configure Grok](#use-live-grok) first. These prompts test different decisions. The exact plan and tool calls can vary.

**Short answer.** Check whether the conductor answers directly and respects the word limit.

```text
Explain why two independent 3-second tasks can finish in 3 seconds, but two dependent ones need 6. Use at most 40 words and no web searches.
```

**Parallel research and review.** Look for independent research tasks and check whether the recommendation addresses the strongest objection.

```text
Write a Markdown report comparing Playwright and Cypress for a small team testing a React app. Research each tool independently using official docs. Compare browser support and CI setup in a table, recommend one, and challenge the recommendation with a counterexample. Cite both sources.
```

**Search followed by Scrape.** With [Olostep enabled](#optional-olostep-tools), compare the first Search result URL with the Scrape input in **Tool activity**.

```text
Use Olostep Search to find the official Vite getting started guide, then use Olostep Scrape on the first result. Quote the npm command for creating a project and link to the page. If the result is unofficial, say so.
```

## Reading the orchestra

Amber tags identify Grok tools and blue tags identify Olostep tools. Select an agent to see **Tool activity**. A glow indicates an active operation. The header counts Grok Web and X calls and shows Olostep operations against the run allowance. Both counts include retries. The source list and Markdown export identify tools when their results match a source URL.

| What you see or hear | What the system is doing |
| --- | --- |
| A musician in the front row | The agent has no prerequisites. Rows further back represent dependency depth. |
| Multiple spotlights and musical parts | Agents are working concurrently. Up to three may run at once. |
| Rising notes and light moving between seats | An agent searched, or a completed result is moving along a dependency. |
| A red musician or empty chair | The agent failed or was skipped. Select it to inspect the reason. |
| The conductor lights up | It is reviewing results against the original goal and plan. |
| A bow and closing cadence | The run succeeded. The result opens in the conductor panel. |

The browser builds the stage and **List** view from the same events. List also works without WebGL. **Sound** is optional. Active agents share an eight-bar theme in 6/8, with violin for researchers, cello for analysts, horn for critics and piano for writers. [Explore the score](frontend/src/music.ts) and [stage motion](frontend/src/stage/motion.ts).

## Use live Grok

Copy [the environment template](backend/.env.example) to `backend/.env` if you do not already have one. Set `PROVIDER_MODE=grok`, `XAI_API_KEY` and `GROK_MODEL`, then restart `npm run dev`. Confirm the **live** badge before generating a plan. Planning, agent work and review can incur charges.

The [backend provider](backend/src/grok.ts) uses the OpenAI JavaScript SDK to call **xAI’s Responses API** at `https://api.x.ai/v1`. The conductor requests structured plans and assigns `web_search`, `x_search`, both or neither to each worker. The API key stays on the server.

### Optional Olostep tools

Set `OLOSTEP_API_KEY` in `backend/.env` alongside your Grok settings and restart the API. Reload the browser and check for the **live** badge and **Olostep 0/6** counter. A missing key shows **Olostep off**. The conductor plans each Olostep operation as its own seat. The scheduler calls Olostep directly with the planned query or URLs, without a Grok worker call. Grok still plans the team, interprets the evidence and reviews the result. Check **Tool activity** for execution results and skipped requests.

| Tool | When to use it |
| --- | --- |
| `olostep_search` | Find up to five source links with snippets. |
| `olostep_scrape` | Read a primary source as Markdown. |
| `olostep_crawl` | Discover up to three pages on one site. |
| `olostep_batch` | Read two or three known URLs together. |

Try *Compare the installation instructions at https://vite.dev/guide/ and https://vitest.dev/guide/ using Olostep Batch. Cite both pages.* Inspect the proposed tools before pressing **Perform**. Selected queries and URLs go to Olostep, and excerpts go back to Grok. Both services may charge for use. See [limits and data flow](docs/architecture.md#direct-olostep-tasks).

## Verify the implementation

```bash
npm test
npm run typecheck
npm run build
```

The Vitest suite runs without credentials. For a browser-free demonstration, [run the API check](docs/verification.md#verify-a-revision-from-the-terminal) to assert exactly which agents repeated and who delivered the report.

| Question | Implementation | Automated checks |
| --- | --- | --- |
| Can a cyclic or malformed plan run? | [Plan validation](backend/src/validate.ts) | [Graph rules](backend/test/validate.test.ts) |
| Who controls concurrency and retries? | [Scheduler](backend/src/scheduler.ts) | [Parallelism, timeouts and revisions](backend/test/scheduler.test.ts) |
| How does the conductor retain context? | [Conversation builder](backend/src/prompts.ts) | [Conversation history](backend/test/scheduler.test.ts) |
| Which tasks bypass Grok workers? | [Olostep client](backend/src/olostep.ts) and [Grok provider](backend/src/grok.ts) | [Mock HTTP and SDK tests](backend/test/olostep.test.ts) |
| How are searches and citations extracted? | [Grok stream collector](backend/src/grokStream.ts) | [Stream events](backend/test/grokWorker.test.ts) |
| Can the browser resume after a disconnect? | [Event store](backend/src/store.ts) and [shared reducer](shared/runState.ts) | [SSE replay and recovery](backend/test/runs.test.ts) |

## Scope and contributing

Senfoni is a local, single-user application. One run can be active per API process. Recent event histories live in memory. Successful results are also saved to `backend/runs/<runId>/report.md`. Review generated claims against their sources before relying on them.

For the design decisions and limits, see [Architecture](docs/architecture.md). For commands, configuration, endpoint contracts and troubleshooting, see [Verification and API](docs/verification.md).

Enable the repository’s [pre-commit hook](.githooks/pre-commit) once per clone with `git config core.hooksPath .githooks`. Keep credentials, manually entered test data and run artifacts out of Git. Use only synthetic fixtures.

[MIT License](LICENSE)
