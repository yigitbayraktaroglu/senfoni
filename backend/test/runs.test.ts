import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../shared/schemas";
import { createApp } from "../src/app";
import { createFixtureProvider } from "../src/fixture";
import { createReportWriter } from "../src/report";
import { RunStore } from "../src/store";

const json = (res: Response): Promise<any> => res.json();
const runsDir = pathToFileURL(mkdtempSync(join(tmpdir(), "senfoni-runs-")) + "/");

function makeApp(speed = 0.01) {
  return createApp({
    provider: createFixtureProvider({ delayMs: 0, speed }),
    store: new RunStore(5),
    scheduler: { writeReport: createReportWriter({ runsDir }) },
  });
}
type App = ReturnType<typeof makeApp>;

const postJson = (app: App, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function startRun(app: App, goal = "Compare two phones") {
  const { plan } = await json(await postJson(app, "/api/plan", { goal }));
  const res = await postJson(app, "/api/runs", { plan });
  expect(res.status).toBe(201);
  return (await json(res)).runId as string;
}

/** Reads the whole SSE stream (it closes after the terminal event) into events. */
async function readEvents(res: Response): Promise<Array<{ id: string; event: string; data: RunEvent }>> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((block) => block.includes("data:"))
    .map((block) => {
      const field = (name: string) => block.split("\n").find((l) => l.startsWith(`${name}:`))!.slice(name.length + 1).trim();
      return { id: field("id"), event: field("event"), data: JSON.parse(field("data")) };
    });
}

describe("run API", () => {
  it("streams a whole fixture run over SSE and serves the report", async () => {
    const app = makeApp();
    const runId = await startRun(app);
    const res = await app.request(`/api/runs/${runId}/events`);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const events = await readEvents(res);

    expect(events[0]!.event).toBe("run.started");
    expect(events.at(-1)!.event).toBe("run.succeeded");
    expect(events.map((e) => Number(e.id))).toEqual(events.map((_, i) => i));
    expect(events.every((e) => e.event === e.data.type)).toBe(true);
    const started = events.filter((e) => e.event === "agent.started").map((e) => (e.data as any).agentId);
    expect(started.slice(0, 3).sort()).toEqual(["galaxy_specs", "iphone_specs", "owner_sentiment"]);
    expect(events.some((e) => e.event === "agent.searched")).toBe(true);

    const snapshot = await json(await app.request(`/api/runs/${runId}`));
    expect(snapshot.state).toMatchObject({ status: "succeeded", lastSeq: events.length - 1 });
    expect(snapshot.plan.finalAgentId).toBe("guide_writer");

    const report = await app.request(`/api/runs/${runId}/report`);
    expect(report.headers.get("content-type")).toMatch(/text\/markdown/);
    expect(report.headers.get("content-disposition")).toMatch(/senfoni-report\.md/);
    const md = await report.text();
    expect(md).toMatch(/^> \*\*Fixture run\.\*\*/);
    expect(md).toContain("# iPhone 17 Pro vs Galaxy S26 Ultra");
    expect(md).toContain("## Sources gathered by the agents");
    expect(md).toMatch(/fixture mode · \d{4}-\d\d-\d\d \d\d:\d\d UTC\*\n$/);
    expect(readFileSync(new URL(`${runId}/report.md`, runsDir), "utf8")).toBe(md);
  });

  it("replays only events after Last-Event-ID", async () => {
    const app = makeApp();
    const runId = await startRun(app);
    const all = await readEvents(await app.request(`/api/runs/${runId}/events`));
    const tail = await readEvents(await app.request(`/api/runs/${runId}/events`, { headers: { "Last-Event-ID": "5" } }));
    expect(tail[0]!.id).toBe("6");
    expect(tail).toHaveLength(all.length - 6);
    const none = await readEvents(await app.request(`/api/runs/${runId}/events?after=${all.length - 1}`));
    expect(none).toEqual([]);
  });

  it("shows a failed run with skipped agents and no report", async () => {
    const app = makeApp();
    const runId = await startRun(app, "make it fail");
    const events = await readEvents(await app.request(`/api/runs/${runId}/events`));
    expect(events.at(-1)!.event).toBe("run.failed");
    expect(events.find((e) => e.event === "agent.skipped")!.data).toMatchObject({ agentId: "guide_writer", reason: "dependency_failed", blockedBy: "x_sentiment" });
    const report = await app.request(`/api/runs/${runId}/report`);
    expect(report.status).toBe(409);
    expect((await json(report)).error.code).toBe("REPORT_NOT_READY");
  });

  it("allows one active run at a time", async () => {
    const app = makeApp(1); // real speed: the first run is still going
    const runId = await startRun(app);
    const { plan } = await json(await app.request(`/api/runs/${runId}`));
    const second = await postJson(app, "/api/runs", { plan });
    expect(second.status).toBe(409);
    expect((await json(second)).error.code).toBe("RUN_ACTIVE");
    const report = await app.request(`/api/runs/${runId}/report`);
    expect(report.status).toBe(409);
  });

  it("validates the plan sent by the client", async () => {
    const app = makeApp();
    const bad = await postJson(app, "/api/runs", { plan: { name: "x", finalAgentId: "w", agents: [] } });
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.code).toBe("PLAN_INVALID");
    expect((await postJson(app, "/api/runs", "nope")).status).toBe(400);
  });

  it("returns 404 for unknown runs", async () => {
    const app = makeApp();
    for (const path of ["/api/runs/nope", "/api/runs/nope/events", "/api/runs/nope/report"]) {
      const res = await app.request(path);
      expect(res.status).toBe(404);
    }
  });
});
