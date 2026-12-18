# Verification and API

[Senfoni](../README.md) · [Architecture](architecture.md)

## Local checks

Run `npm ci` at the repository root with Node.js 22.12+ on the 22.x line or Node.js 24 and npm. The first three commands below run without an xAI key or a running server.

| Command | What it covers |
| --- | --- |
| `npm test` | Vitest suite across the backend, shared state and frontend logic |
| `npm run typecheck` | TypeScript project, tooling, server and browser configurations |
| `npm run build` | Vite production web build in `frontend/dist/` |
| `npm run dev` | API and Vite together |
| `npm run dev:api` | API only, with file watching |
| `npm run dev:web` | Vite only, with `/api` proxied to the local backend |

For a focused check, run `npm test -- backend/test/scheduler.test.ts backend/test/runs.test.ts`. These tests exercise parallel scheduling, failure propagation, the conductor’s history, selective retries, streaming and Markdown delivery. The [run tests](../backend/test/runs.test.ts) use an accelerated fixture provider and a temporary output directory.

## Verify a revision from the terminal

Start `PROVIDER_MODE=fixture npm run dev:api` in a POSIX shell, or reuse an idle fixture server on port 8787. Run the following in a second terminal. It uses only Node.js built-ins, checks the mode before planning, waits for the event stream to close and reads the final snapshot and download.

```bash
node --input-type=module <<'JS'
import assert from "node:assert/strict";

const base = "http://localhost:8787/api";
async function request(path, body) {
  const response = await fetch(base + path, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw Error(await response.text());
  return response;
}

assert.equal((await (await request("/health")).json()).mode, "fixture");
const goal = "Write a phone buying guide. Retry.";
const { plan } = await (await request("/plan", { goal })).json();
const { runId } = await (await request("/runs", { goal, plan })).json();
const path = "/runs/" + runId;
const events = await (await request(path + "/events")).text();
assert.match(events, /event: *conductor\.sentBack/);
const { state } = await (await request(path)).json();
assert.equal(state.status, "succeeded");
assert.equal(state.conductor.round, 2);
assert.equal(state.answerFrom, "writer");
const attempts = Object.fromEntries(
  Object.entries(state.agents).map(([id, agent]) => [id, agent.attempt])
);
assert.deepEqual(attempts, {
  iphone_specs: 2, galaxy_specs: 1, owner_sentiment: 1,
  spec_analyst: 2, guide_writer: 2
});
const report = await (await request(path + "/report")).text();
assert.match(report, /Fixture run/);
assert.match(report, /Sources gathered by the agents/);
console.table(attempts);
console.log("Verified two reviews, three repeated tasks and a Markdown report.");
JS
```

The expected counts come from the [plan](../backend/fixtures/phone-comparison.plan.json) and [conductor script](../backend/fixtures/phone-comparison.work.json). The test checks orchestration and the delivery contract. It does not measure live model quality or validate the phone specifications.

## Verify Olostep without credentials

Run `npm test -- backend/test/olostep.test.ts backend/test/fixture.test.ts`. A mock HTTP test asserts the exact request order after planning. Olostep Search and Scrape run directly, followed by Grok analysis and conductor review. It checks that the analyst receives the retrieved text and URL. They cover invalid arguments, budgets and partial results. The fixture scenario exercises the event path independently. Neither check contacts Olostep or xAI.

## HTTP contract

The [Hono routes](../backend/src/app.ts) use JSON except for the event stream and Markdown download. See [shared schemas](../shared/schemas.ts) for field types.

| Method | Path | Input and result |
| --- | --- | --- |
| GET | `/api/health` | Returns `{ ok, mode }` plus a boolean `olostep` in Grok mode. This reads the configured provider, without contacting xAI. |
| POST | `/api/plan` | Send `{ goal }`. Returns `{ plan, order, depths, mode, attempts }`. |
| POST | `/api/runs` | Send `{ goal, plan }` using the nested plan from the previous response. Returns HTTP 201 and `{ runId }`. |
| GET | `/api/runs/:id` | Returns `{ runId, plan, state }`. Inspect `state.agents`, `state.conductor.notes` and `state.answerFrom`. |
| GET | `/api/runs/:id/events` | Server-sent events until success or failure. Send `Last-Event-ID` or `?after=N` to resume after sequence N. |
| GET | `/api/runs/:id/report` | Downloads `text/markdown` for either answer form. |

Each SSE message has a numeric `id`, an `event` name and a JSON `data` payload. For a live view of a known run in a POSIX shell, set `RUN_ID` to its ID and use `curl -N "http://localhost:8787/api/runs/$RUN_ID/events"`. A completed run replays its retained history and closes the stream.

Errors use `{ "error": { "code": "...", "message": "..." } }`. A successful run creation means the scheduler accepted the job. Inspect the terminal event to determine its outcome.

| Symptom | Next check |
| --- | --- |
| `400 BAD_REQUEST` or `422 PLAN_INVALID` | Check the goal length, nested plan and [graph rules](../backend/src/validate.ts). |
| `409 RUN_ACTIVE` | Wait for the active run to end. |
| `409 REPORT_NOT_READY` | Inspect the snapshot for a pending or failed run. |
| `404 NOT_FOUND` on a run | The ID may be unknown, evicted or lost after an API restart. Check the local report directory. |
| `502 PROVIDER_ERROR` or `504 PLAN_TIMEOUT` | Check the backend configuration, provider availability and model access. |
| Stage unavailable | Use **List**. The browser can still inspect searches, outputs and the final result. |

## Configuration and live checks

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROVIDER_MODE` | `fixture` | Set to `grok` for real model calls. |
| `XAI_API_KEY` | Unset | Required by the live backend. |
| `OLOSTEP_API_KEY` | Unset | Optional, enables Olostep tools in Grok mode. |
| `GROK_MODEL` | Unset | Choose a model available to your xAI account that supports the operations used by the provider. |
| `API_PORT` | `8787` | For a custom port, set it in the shell for both Vite and the API, e.g. `API_PORT=8788 npm run dev`. |

For live mode, copy [backend/.env.example](../backend/.env.example) to `backend/.env` and fill in your values. Vite’s [proxy configuration](../vite.config.ts) reads the shell environment. Restart the processes after configuration changes.

**Live checks incur usage charges.** With credentials configured, `npm run smoke -- plan` probes structured output with a small test schema, `npm run smoke -- work` probes streamed web and X searches, and `npm run smoke -- limit` probes tool-call limits. The [smoke script](../backend/scripts/smoke.ts) calls xAI directly, even when the application is in fixture mode. For an end-to-end live check, run the app with `PROVIDER_MODE=grok`, inspect the proposed plan and perform it. Agent choices, searches and revisions may vary.
