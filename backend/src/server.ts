import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { loadConfig } from "./config";

const config = loadConfig();
const app = new Hono();

app.get("/api/health", (c) => c.json({ ok: true, mode: config.mode }));

app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "No such route." } }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: { code: "INTERNAL", message: "Something went wrong on the server." } }, 500);
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Senfoni API on http://localhost:${info.port} (${config.mode} mode)`);
});
