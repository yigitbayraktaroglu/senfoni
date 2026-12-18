# Senfoni

**Your agents, conducted.** Senfoni turns a goal into a small team of AI agents. A planner writes the team as a dependency graph, the agents run in parallel where they can, and the last agent writes a Markdown report. The browser shows every agent's progress live.

## Requirements

- Node.js 22 or later
- An xAI API key, only for live runs. Fixture mode needs no key.

## Quick start

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Without a `backend/.env`, the API starts in fixture mode, so you can try the whole flow offline and for free.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the API (port 8787, restarts on code changes) and the Vite web app (port 5173) together. Vite forwards `/api` to the API. |
| `npm run dev:api` | Starts only the API. |
| `npm run dev:web` | Starts only the web app. |
| `npm test` | Runs the Vitest suite once. |
| `npm run typecheck` | Type-checks the root config, the backend and the frontend. |
| `npm run build` | Builds the web app into `frontend/dist`. |
| `npm run smoke [plan\|work\|limit]` | Calls the live Grok API to check planning, a streamed worker with search, and the tool-call limit. Needs `backend/.env` and costs a little. |

## Modes

The API runs in one of two modes, chosen by `PROVIDER_MODE`.

- **`fixture`** (default): synthetic plans and agent outputs with realistic timing. It goes through the same planner, scheduler, event stream and report as a live run. Every goal returns the same phone-comparison plan. A goal containing "fail" returns a plan where one agent fails and its dependents are skipped. Reports from fixture runs say they hold synthetic data.
- **`grok`**: real runs on xAI's Grok with web and X search.

To set up live runs, copy the example file and fill it in:

```bash
cp backend/.env.example backend/.env
```

```dotenv
XAI_API_KEY=your-xai-api-key
GROK_MODEL=your-grok-model-id
PROVIDER_MODE=grok
```

To force fixture mode for one session while `backend/.env` says `grok` (a variable that is already set is not overwritten by the env file):

```bash
PROVIDER_MODE=fixture npm run dev
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `PROVIDER_MODE` | `fixture` | `grok` or `fixture` |
| `XAI_API_KEY` | none | Required in `grok` mode |
| `GROK_MODEL` | none | Required in `grok` mode |
| `API_PORT` | `8787` | API port; Vite forwards `/api` to it |

## Using the web app

1. Type a goal and press **Generate**. The plan appears as rows: agents with no dependencies sit in Row 1, and each later row waits on the rows above.
2. Press **Perform**. Cards change status as agents start, finish, fail or are skipped. Click a card to see its task, searches, streamed text and sources.
3. When the run finishes, **Download report** gives the final Markdown report. Reports are also saved to `backend/runs/<runId>/report.md`.

Editing the goal clears the plan. The goal is locked while a run is active, and only one run can be active at a time.

## API

| Method and path | What it does |
| --- | --- |
| `GET /api/health` | `{ ok, mode }` |
| `POST /api/plan` | `{ goal }` → a validated plan with execution order and depths |
| `POST /api/runs` | `{ plan }` → `{ runId }`; `409 RUN_ACTIVE` if a run is already active |
| `GET /api/runs/:id` | Current run state |
| `GET /api/runs/:id/events` | Server-sent events for the run; supports `Last-Event-ID` to resume |
| `GET /api/runs/:id/report` | The final report as Markdown |

## Project layout

| Path | What |
| --- | --- |
| `backend/src/` | Hono API: planner, scheduler, Grok and fixture providers, run store, report |
| `backend/prompts/` | Planner and worker prompt templates (`{{placeholder}}` Markdown files and `fragments.json`) |
| `backend/fixtures/` | Synthetic plans and agent scripts for fixture mode |
| `backend/test/` | Vitest tests |
| `backend/scripts/smoke.ts` | Live API smoke test |
| `shared/` | Zod schemas and the run-state reducer used by both the API and the web app |
| `frontend/src/` | React web app |

## Before you commit

The repository is public. Turn on the pre-commit hook once per clone. It blocks env files, keys, local run data and secret-looking strings:

```bash
git config core.hooksPath .githooks
```

Committed fixtures must be synthetic. Never commit `backend/.env` or anything in `backend/runs/`.
