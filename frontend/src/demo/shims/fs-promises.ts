/** The demo keeps reports in memory; the backend's disk writer must not run in the browser. */
function unavailable(..._args: unknown[]): never {
  throw new Error("The static demo cannot write files.");
}
export const mkdir = unavailable;
export const writeFile = unavailable;
