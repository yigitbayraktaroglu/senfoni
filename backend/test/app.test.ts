import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createFixtureProvider } from "../src/fixture";
import { ProviderError, type Provider } from "../src/provider";

// Response bodies are checked by shape in each test.
const json = (res: Response): Promise<any> => res.json();
const notUsed = async (): Promise<never> => { throw new Error("not used in this test"); };

const fixtureApp = createApp({ provider: createFixtureProvider({ delayMs: 0 }) });
const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/api/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("API", () => {
  it("reports the mode on /api/health", async () => {
    expect(await json(await fixtureApp.request("/api/health"))).toEqual({ ok: true, mode: "fixture" });
  });

  it("returns a validated plan from POST /api/plan", async () => {
    const res = await post(fixtureApp, { goal: "Compare two phones and write a buying guide" });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ mode: "fixture", attempts: 1, depths: { guide_writer: 2 } });
    expect(body.order).toHaveLength(5);
  });

  it("rejects a missing, empty or overlong goal with 400", async () => {
    for (const body of [{}, { goal: "   " }, { goal: "x".repeat(1001) }]) {
      const res = await post(fixtureApp, body);
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe("BAD_REQUEST");
    }
    const notJson = await fixtureApp.request("/api/plan", { method: "POST", body: "{" });
    expect(notJson.status).toBe(400);
  });

  it("maps planner errors to status codes without provider details", async () => {
    const broken: Provider = {
      mode: "grok",
      draftPlan: async () => { throw new ProviderError("The Grok API request failed (503)."); },
      work: notUsed,
      close: notUsed,
    };
    const res = await post(createApp({ provider: broken }), { goal: "x" });
    expect(res.status).toBe(502);
    expect(await json(res)).toEqual({ error: { code: "PROVIDER_ERROR", message: "The Grok API request failed (503)." } });

    const invalid: Provider = { mode: "grok", draftPlan: async () => "{}", work: notUsed, close: notUsed };
    const res2 = await post(createApp({ provider: invalid }), { goal: "x" });
    expect(res2.status).toBe(422);
    expect((await json(res2)).error.code).toBe("PLAN_INVALID");
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await fixtureApp.request("/api/nope");
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe("NOT_FOUND");
  });
});
