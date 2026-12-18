import { Hono, type Context } from "hono";
import { PlanRequestSchema, type ApiError, type ErrorCode } from "../../shared/schemas";
import { PlanError, generatePlan } from "./planner";
import type { Provider } from "./provider";

const STATUS: Record<ErrorCode, 400 | 404 | 422 | 500 | 502 | 504> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  PLAN_INVALID: 422,
  INTERNAL: 500,
  PROVIDER_ERROR: 502,
  PLAN_TIMEOUT: 504,
};

function fail(c: Context, code: ErrorCode, message: string) {
  return c.json<ApiError>({ error: { code, message } }, STATUS[code]);
}

export function createApp({ provider }: { provider: Provider }) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true, mode: provider.mode }));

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

  app.notFound((c) => fail(c, "NOT_FOUND", "No such route."));
  app.onError((err, c) => {
    console.error(err);
    return fail(c, "INTERNAL", "Something went wrong on the server.");
  });
  return app;
}
