# Senfoni

**Your agents, conducted.** Senfoni turns a goal into a small team of AI agents, led by a conductor. The conductor plans the team as a dependency graph, the agents run in parallel where they can, and then the conductor reads their results. It answers you itself, or delivers a report when you asked for one, and it can send agents back to fix their work first. The browser shows every step live.

## How a run works

1. **Plan.** The conductor picks the agents, their tasks, tools and dependencies, and the form of the result: a direct answer, or a report written by a writer agent when the goal asks for a document.
2. **Perform.** Agents with no dependencies start at once; the others start when their inputs are ready. At most three run at the same time.
3. **Close.** The conductor reviews every result in the same conversation it planned in. It writes the answer, delivers the writer's report, or sends up to two agents back with a note; those agents and the ones that depend on them run again, and the conductor closes once more. Sending back is optional and happens at most once per run.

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

- **`fixture`** (default): synthetic plans, agent outputs and conductor replies with realistic timing. It goes through the same planner, scheduler, event stream and result file as a live run. A goal that asks for a guide, report or write-up gets a phone buying guide plan; any other goal gets a short phone battery answer. A goal containing "retry" makes the conductor send one agent back. A goal containing "fail" makes one agent fail on its first attempt, and the conductor sends it back. Results from fixture runs say they hold synthetic data.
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

1. Type a goal and press **Generate**. The plan appears on the stage: the conductor on the podium, agents with no dependencies in the front row, and each row further back waiting on the rows in front. **Stage | List** switches to a plain list of the same rows; the list is also shown when the browser cannot draw the stage.
2. Press **Perform**. The conductor cues each agent as it starts; a running agent is in the spotlight, notes rise when it searches, and it turns green when done, red when it fails, or leaves an empty chair when skipped. Click an agent or its label to see its task, searches, streamed text and sources.
3. The conductor stands on the podium (in the list, its card sits above the rows). It lights up while the conductor reviews, and its panel shows the answer as it streams and any agents it sent back. A sent-back agent shows its attempt number and the conductor's note.
4. When the run finishes, **Download answer** or **Download report** gives the result as Markdown. It is also saved to `backend/runs/<runId>/report.md`.

**Sound on/off** controls both views. Audio starts when you press **Perform**. Researchers play violin tones, analysts cello, critics horn and writers piano. Active agents play a shared eight-bar theme in 6/8. The first active agent carries the tune, and others add harmony and rhythm. Searches and agent outcomes accent the next eighth note. The piano softens during review, and a short cadence closes the run. On stage, lights travel along the dependency lines as agents finish. When the run succeeds, the musicians bow and the conductor panel opens with the result. You can still select any agent to inspect its work.

Editing the goal clears the plan. The goal is locked while a run is active, and only one run can be active at a time.

## API

| Method and path | What it does |
| --- | --- |
| `GET /api/health` | `{ ok, mode }` |
| `POST /api/plan` | `{ goal }` → a validated plan with execution order and depths |
| `POST /api/runs` | `{ goal, plan }` → `{ runId }`; `409 RUN_ACTIVE` if a run is already active |
| `GET /api/runs/:id` | Current run state |
| `GET /api/runs/:id/events` | Server-sent events for the run; supports `Last-Event-ID` to resume |
| `GET /api/runs/:id/report` | The result (answer or report) as Markdown |

## Project layout

| Path | What |
| --- | --- |
| `backend/src/` | Hono API: planner, scheduler with the conductor's closing turns, Grok and fixture providers, run store, result file |
| `backend/prompts/` | Conductor and worker prompt templates (`{{placeholder}}` Markdown files and `fragments.json`) |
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

## License

MIT. See [LICENSE](LICENSE).
