/**
 * The static demo's stand-in for backend/src/files.ts: the same prompt and fixture
 * files, bundled at build time instead of read from disk.
 */
const files = import.meta.glob<string>(["../../../backend/prompts/*", "../../../backend/fixtures/*"], {
  query: "?raw",
  import: "default",
  eager: true,
});

export function readBackendFile(path: string): string {
  const text = files[`../../../backend/${path}`];
  if (text === undefined) throw new Error(`The demo bundle has no backend/${path}.`);
  return text;
}
