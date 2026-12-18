import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { createFixtureProvider } from "./fixture";
import { createGrokProvider } from "./grok";

const config = loadConfig();
const provider = config.mode === "grok" ? createGrokProvider(config) : createFixtureProvider();
const app = createApp({ provider, model: config.mode === "grok" ? config.grokModel : undefined });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  const model = config.mode === "grok" ? `, model ${config.grokModel}` : "";
  console.log(`Senfoni API on http://localhost:${info.port} (${config.mode} mode${model})`);
});
