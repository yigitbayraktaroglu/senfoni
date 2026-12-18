/**
 * The static demo's backend: the real Hono app with the fixture provider, running in the
 * page. The planner, validator, scheduler and event stream are the same code as on the
 * server; only the report stays in memory instead of being written to disk.
 */
import { createApp } from "../../../backend/src/app";
import { createFixtureProvider } from "../../../backend/src/fixture";
import { buildReport } from "../../../backend/src/report";

const app = createApp({
  provider: createFixtureProvider(),
  scheduler: { writeReport: async (run, result, outputs) => buildReport(run, result, outputs) },
});

export function handle(path: string, init?: RequestInit): Promise<Response> {
  return Promise.resolve(app.fetch(new Request(new URL(path, location.origin), init)));
}
