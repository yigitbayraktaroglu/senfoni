/**
 * Reads a text file that ships with the backend, such as backend/prompts/planner-system.md.
 * The static demo build swaps this module for frontend/src/demo/files.ts, which bundles
 * the same files, so it is the only place the backend reads its own files from disk.
 */
import { readFileSync } from "node:fs";

export function readBackendFile(path: `${"prompts" | "fixtures"}/${string}`): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}
