/**
 * Types only: the demo build swaps backend/src/files.ts, the one module that reads files,
 * for ../files.ts, so this never runs. It lets the frontend typecheck follow the backend.
 */
export function readFileSync(_path: URL, _encoding: "utf8"): string {
  throw new Error("The static demo cannot read files.");
}
