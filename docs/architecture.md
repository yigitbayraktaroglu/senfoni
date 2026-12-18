# How Senfoni conducts a run

[Senfoni](../README.md) · [Verification and API](verification.md)

The conductor makes decisions that require judgment. TypeScript enforces the execution rules. This split lets the model choose a different team for each goal while keeping scheduling, retries and event replay testable with synthetic data.

## One run, two kinds of context

```mermaid
sequenceDiagram
    actor User
    participant UI as React client
    participant API as Hono API
    participant C as Conductor
    participant S as Scheduler
    participant W as Workers
    User->>UI: Generate
    UI->>API: Goal
    API->>C: Rules and goal
    C-->>API: Proposed plan
    API-->>UI: Validated plan, order and depths
    User->>UI: Perform
    UI->>API: Goal and plan
    API->>API: Revalidate plan
    API->>S: Start run
    API-->>UI: Run ID
    UI->>API: Subscribe to run events
    loop While tasks are ready
        S->>W: Task, tools and direct inputs
        W-->>S: Searches, text and sources
        S-->>UI: Run events via API
    end
    S->>C: Rules, goal, original plan and results
    opt One revision round
        C-->>S: send_back with notes
        S->>W: Repeat affected tasks in dependency order
        W-->>S: Updated results
        S->>C: Prior conversation, feedback and updated results
    end
    C-->>S: Direct answer or deliver_report
    S-->>UI: Result available via API
```

**One conductor conversation.** Generating a plan and starting a run are separate HTTP requests. At run start, [`conductorConversation`](../backend/src/prompts.ts) reconstructs the system instructions, goal and accepted plan as an assistant message. The scheduler appends results and records the conductor’s decision. If it asks for revisions, the next request includes that history plus the new results for affected agents. Senfoni sends the context explicitly on each call. There is no dependency on a provider-side session ID.

**Separate worker calls.** Each worker gets its own instructions, expected output, allowed tools and the outputs of its direct prerequisites. A worker asked to revise also receives a note and its previous output when available. The [prompt templates](../backend/prompts/) keep the text separate from the [request construction](../backend/src/grok.ts).

## From a model proposal to an executable plan

1. The [planner](../backend/src/planner.ts) requests structured JSON. The live provider derives its strict output schema from the shared [Zod plan schema](../shared/schemas.ts).
2. The [validator](../backend/src/validate.ts) checks identifiers, roles, tools, dependency references and cycles. It computes a topological order and the longest dependency path to each agent. After an invalid draft, the conductor receives the draft and validation errors in the same conversation. Planning stops at the first valid result or after three drafts.
3. An **answer** plan has no writer. A **report** plan has one terminal writer reachable from every other agent. The API validates the submitted plan again when the client starts a run.
4. The [scheduler](../backend/src/scheduler.ts) starts eligible workers as capacity opens. For example, an analyst waiting for two spec sheets can start while an unrelated researcher is still reading X posts. Stage rows show depth. They impose no synchronization barrier.

## Direct Olostep tasks

The [planner](../backend/src/grok.ts) can mix model workers and direct operations in one graph. The [scheduler](../backend/src/scheduler.ts) sends each task down exactly one execution path. A Grok worker may use native web and X tools. A direct researcher has `tools: []` and an `operation`. It uses no Grok worker tokens. Planning, subsequent analysis and review still use Grok.

For example, the following two entries can appear in the `agents` array of an answer plan. The scheduler reads the first result URL from the Search node’s structured sources. It never parses model prose to choose the URL.

```json
[
  {
    "id": "find", "name": "Find docs", "role": "researcher",
    "task": "Find the Vite guide.", "expectedOutput": "Source links",
    "tools": [], "dependsOn": [],
    "operation": { "name": "olostep_search", "query": "Vite official guide", "urls": [] }
  },
  {
    "id": "read", "name": "Read guide", "role": "researcher",
    "task": "Read the first result.", "expectedOutput": "Page Markdown",
    "tools": [], "dependsOn": ["find"],
    "operation": { "name": "olostep_scrape", "query": "", "urls": [] }
  }
]
```

For known pages, the conductor can put URLs directly in the operation and leave `dependsOn` empty. A dependent read accepts one Search parent. Batch takes up to three distinct links and requires at least two. The [validator](../backend/src/validate.ts) checks the plan before execution. The direct executor checks resolved URLs again before spending the run allowance. Failed or empty retrievals block dependents. Partial results carry a warning.

- [Search](https://docs.olostep.com/features/search) returns snippets. [Scrape](https://docs.olostep.com/features/scrapes) returns up to 9,000 characters of Markdown to downstream tasks. Both have a 30-second local deadline.
- [Crawl](https://docs.olostep.com/features/crawls) and [Batch](https://docs.olostep.com/features/batches) create asynchronous jobs. The [client](../backend/src/olostep.ts) polls every two seconds, then retrieves up to three pages and returns at most 3,000 characters per page. It keeps successful pages if another retrieval fails. The local deadline is 85 seconds. Remote jobs may outlive that deadline and consume credits.
- The UI shows pending calls, results and errors under **Tool activity**. The reducer pairs `agent.toolStarted` and `agent.searched` by agent and call ID. When a native search only reports completion, it counts once with no inferred duration.
- A plan may contain at most four Olostep operations, so revisions have budget left. Each direct attempt uses one of six Olostep operations per run, including attempts that time out. A revision repeats the approved parameters and resolves any upstream links again. Polling and retrieval are part of the same job. These limits count operations, not provider credits.

## Review and recovery

The [Grok provider](../backend/src/grok.ts) streams worker and closing responses through a [collector](../backend/src/grokStream.ts). It extracts search events, text deltas, citations and function calls. If the conductor streams text and then calls a function, `answer.discarded` clears the provisional answer.

| Decision | Effect |
| --- | --- |
| Return text | The conductor supplies the answer. It can also write a fallback when a report is unavailable. |
| `deliver_report` | Available when a writer result exists. The scheduler delivers the writer’s text directly. |
| `send_back` | The scheduler filters unknown or duplicate IDs and empty notes, limits the requests, and resets the selected tasks and all downstream dependents. |

A failed agent blocks its dependents while independent branches continue. Review can recover the blocked branch. In the [failure fixture](../backend/fixtures/phone-comparison-fail.plan.json), the X sentiment scout fails and the writer is skipped. After the scout succeeds on attempt two, the writer can start for the first time. The distinction between a skipped task and a failed attempt is visible in the [run events](../shared/schemas.ts).

The [report writer](../backend/src/report.ts) appends sources deduplicated by URL and a footer with the plan, authorship, provider and UTC timestamp. Fixture exports carry a synthetic-data notice. A write failure fails the run.

## One event stream for the UI and the music

The [store](../backend/src/store.ts) assigns each event a run ID, sequence number and timestamp. It batches text deltas on a 150 ms timer and flushes before state transitions. The server snapshot and browser use the same [immutable reducer](../shared/runState.ts).

- The [SSE endpoint](../backend/src/app.ts) replays retained events after the last received ID, then switches to live delivery. The [browser subscriber](../frontend/src/runReducer.ts) validates events and ignores duplicates before invoking audio cues.
- [Stage](../frontend/src/stage/StageView.tsx) and [List](../frontend/src/ListView.tsx) read the same state. The [detail panel](../frontend/src/DetailPanel.tsx) shows task dependencies, searches, outputs, sources and review notes.
- [Web Audio](../frontend/src/sound.ts) schedules an [eight-bar arrangement](../frontend/src/music.ts) according to active roles. Changes in concurrency alter the arrangement. Search, success and failure events add accents.

## Execution limits

| Resource | Default | Enforced by |
| --- | --- | --- |
| Goal and team | Up to 1,000 characters and 1–6 agents | [Schemas](../shared/schemas.ts) and [validator](../backend/src/validate.ts) |
| Planning | 45 seconds shared across up to three drafts | [Planner](../backend/src/planner.ts) |
| Work | Three concurrent agents, 45 seconds per attempt (120 with Crawl or Batch), 240-second run timer for agent work | [Scheduler](../backend/src/scheduler.ts) |
| Review | 60 seconds per closing call, one revision round targeting up to two agents directly | [Scheduler](../backend/src/scheduler.ts) |
| Output tokens per request | Plan 2,000, worker 1,200, writer 2,500, closing answer 1,500 or report 2,500 | [Live requests](../backend/src/grok.ts) |
| Input text budgets | 24,000 characters for upstream outputs, 40,000 for results per review turn | [Prompt builder](../backend/src/prompts.ts) |
| Retention | One active run, ten most recent runs in memory per API process | [Run store](../backend/src/store.ts) |

The worker prompt asks for at most three searches. Actual usage can exceed this prompt-level limit. The server limits which tools it offers each worker. The model chooses when to call them.

## Operational boundaries

- **Persistence.** A browser disconnect can recover while the API retains the run. Restarting the process loses event history and running work. Saved Markdown files remain on disk and are not reloaded into the API.
- **Deployment.** The API has no user authentication or tenant isolation. Keep it on a trusted local machine. Live requests send the goal and relevant context to xAI.
- **Evidence.** The collector prefers citations and falls back to search sources when there are none. A source list records what agents gathered. It cannot establish that every claim is correct. The [verification guide](verification.md) separates deterministic execution checks from live provider probes.
