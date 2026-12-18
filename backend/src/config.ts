export type ProviderMode = "grok" | "fixture";

export interface Config {
  mode: ProviderMode;
  port: number;
  olostepApiKey?: string;
  xaiApiKey: string | undefined;
  grokModel: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const rawMode = env.PROVIDER_MODE ?? "fixture";
  if (rawMode !== "grok" && rawMode !== "fixture") {
    throw new Error(`PROVIDER_MODE must be "grok" or "fixture", got "${rawMode}".`);
  }
  const config: Config = {
    mode: rawMode,
    olostepApiKey: rawMode === "grok" ? env.OLOSTEP_API_KEY?.trim() || undefined : undefined,
    port: Number(env.API_PORT ?? 8787),
    xaiApiKey: env.XAI_API_KEY?.trim() || undefined,
    grokModel: env.GROK_MODEL?.trim() || undefined,
  };
  if (config.mode === "grok" && (!config.xaiApiKey || !config.grokModel)) {
    throw new Error("PROVIDER_MODE=grok needs XAI_API_KEY and GROK_MODEL in backend/.env.");
  }
  return config;
}
