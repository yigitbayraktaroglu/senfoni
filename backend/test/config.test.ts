import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";

describe("loadConfig", () => {
  it("defaults to fixture mode without any settings", () => {
    expect(loadConfig({}).mode).toBe("fixture");
  });

  it("requires a key and a model in grok mode", () => {
    expect(() => loadConfig({ PROVIDER_MODE: "grok" })).toThrow(/XAI_API_KEY/);
    expect(loadConfig({ PROVIDER_MODE: "grok", XAI_API_KEY: "k", GROK_MODEL: "m" }).mode).toBe("grok");
  });

  it("rejects an unknown mode", () => {
    expect(() => loadConfig({ PROVIDER_MODE: "live" })).toThrow(/PROVIDER_MODE/);
  });
});
