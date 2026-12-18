import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { isTerminal } from "../../shared/runState";
import {
  PlanRequestSchema,
  RunRequestSchema,
  type ApiError,
  type ErrorCode,
  type RunCreatedResponse,
  type RunEvent,
} from "../../shared/schemas";
import { PlanError, generatePlan } from "./planner";
import type { Provider } from "./provider";
import { createReportWriter } from "./report";
import { executeRun, type SchedulerOptions } from "./scheduler";
import { RunActiveError, RunStore, type Run } from "./store";
import { validatePlan } from "./validate";

const STATUS: Record<ErrorCode, 400 | 404 | 409 | 422 | 500 | 502 | 504> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  RUN_ACTIVE: 409,
  REPORT_NOT_READY: 409,
  PLAN_INVALID: 422,
  INTERNAL: 500,
  PROVIDER_ERROR: 502,
  PLAN_TIMEOUT: 504,
};

const KEEP_ALIVE_MS = 15_000;

function fail(c: Context, code: ErrorCode, message: string) {
  return c.json<ApiError>({ error: { code, message } }, STATUS[code]);
}

export interface AppOptions {
  provider: Provider;
  store?: RunStore;
  scheduler?: Partial<SchedulerOptions>;
  model?: string;
}

export function createApp({ provider, store = new RunStore(), scheduler = {}, model }: AppOptions) {
  const app = new Hono();
  const writeReport = scheduler.writeReport ?? createReportWriter({ model });

  const findRun = (c: Context): Run | undefined => store.get(c.req.param("id") ?? "");

  app.get("/api/health", (c) => c.json({ ok: true, mode: provider.mode, ...(provider.mode === "grok" && { olostep: provider.olostep !== undefined }) }));

  app.post("/api/plan", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = PlanRequestSchema.safeParse(body);
    if (!parsed.success) return fail(c, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Send { goal }.");
    try {
      return c.json(await generatePlan(provider, parsed.data.goal));
    } catch (err) {
      if (err instanceof PlanError) return fail(c, err.code, err.message);
      throw err;
    }
  });

  app.post("/api/runs", async (c) => {
    const body = RunRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return fail(c, "BAD_REQUEST", body.error.issues[0]?.path[0] === "goal" ? body.error.issues[0].message : "Send { goal, plan }.");
    // Never trust a plan from the client: validate it again.
    const checked = validatePlan(body.data.plan, provider.olostep !== undefined);
    if (!checked.ok) return fail(c, "PLAN_INVALID", `The plan is invalid: ${checked.errors.slice(0, 3).join(" ")}`);

    let run: Run;
    try {
      run = store.create(checked.plan, provider.mode, body.data.goal);
    } catch (err) {
      if (err instanceof RunActiveError) return fail(c, "RUN_ACTIVE", "Another run is still in progress.");
      throw err;
    }
    executeRun(run, provider, { ...scheduler, writeReport }).catch((err) => console.error(`Run ${run.id} crashed:`, err));
    return c.json<RunCreatedResponse>({ runId: run.id }, 201);
  });

  app.get("/api/runs/:id", (c) => {
    const run = findRun(c);
    if (!run) return fail(c, "NOT_FOUND", "No such run.");
    return c.json({ runId: run.id, plan: run.plan, state: run.state });
  });

  app.get("/api/runs/:id/events", (c) => {
    const run = findRun(c);
    if (!run) return fail(c, "NOT_FOUND", "No such run.");
    const after = Number(c.req.header("Last-Event-ID") ?? c.req.query("after") ?? -1);
    const afterSeq = Number.isFinite(after) ? after : -1;

    return streamSSE(c, async (stream) => {
      const queue: RunEvent[] = [];
      let wake: (() => void) | undefined;
      const off = run.subscribe((event) => {
        queue.push(event);
        wake?.();
      }, afterSeq);
      stream.onAbort(() => wake?.());
      const keepAlive = setInterval(() => void stream.write(": keep-alive\n\n"), KEEP_ALIVE_MS);

      try {
        while (!stream.aborted) {
          while (queue.length) {
            const event = queue.shift()!;
            await stream.writeSSE({ id: String(event.seq), event: event.type, data: JSON.stringify(event) });
            if (event.type === "run.succeeded" || event.type === "run.failed") return;
          }
          if (isTerminal(run.state.status)) return; // replay already past the end
          await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
        }
      } finally {
        off();
        clearInterval(keepAlive);
      }
    });
  });

  app.get("/api/runs/:id/report", (c) => {
    const run = findRun(c);
    if (!run) return fail(c, "NOT_FOUND", "No such run.");
    if (!run.report) return fail(c, "REPORT_NOT_READY", "The report is not ready yet.");
    return c.body(run.report, 200, {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": 'attachment; filename="senfoni-report.md"',
    });
  });

  app.notFound((c) => fail(c, "NOT_FOUND", "No such route."));
  app.onError((err, c) => {
    console.error(err);
    return fail(c, "INTERNAL", "Something went wrong on the server.");
  });
  return app;
}
