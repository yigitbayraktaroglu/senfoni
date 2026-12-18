import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.API_PORT ?? "8787";
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * `vite build --mode demo` bundles the backend into the page with the fixture provider,
 * for a static host such as GitHub Pages. This swaps the few Node-only modules it uses.
 */
function demoBackend(): Plugin {
  const swaps: Record<string, string> = {
    "node:fs/promises": here("frontend/src/demo/shims/fs-promises.ts"),
    "node:timers/promises": here("frontend/src/demo/shims/timers-promises.ts"),
  };
  const files = here("backend/src/files.ts");
  return {
    name: "senfoni-demo-backend",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (swaps[source]) return swaps[source];
      if (source === "./files" && importer?.startsWith(here("backend/src/"))) {
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resolved?.id === files) return here("frontend/src/demo/files.ts");
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: "frontend",
  // GitHub Pages serves a project site under /<repo>/.
  base: mode === "demo" ? (process.env.DEMO_BASE ?? "/senfoni/") : "/",
  plugins: [react(), ...(mode === "demo" ? [demoBackend()] : [])],
  server: {
    port: 5173,
    proxy: { "/api": `http://localhost:${apiPort}` },
  },
  build: { outDir: mode === "demo" ? "dist-demo" : "dist", emptyOutDir: true },
}));
