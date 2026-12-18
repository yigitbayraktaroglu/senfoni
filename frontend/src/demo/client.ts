/**
 * Browser side of the static demo build (vite build --mode demo). Requests to /api go to
 * the in-page backend in ./server instead of the network. Outside demo builds DEMO is
 * false, so bundlers drop the in-page backend.
 */
export const DEMO = import.meta.env.MODE === "demo";

export async function demoFetch(path: string, init?: RequestInit): Promise<Response> {
  const { handle } = await import("./server");
  return handle(path, init);
}

/**
 * An EventSource over demoFetch. It reads the backend's SSE stream once and dispatches each
 * event by name, which is all useRunStream needs; there is no reconnect, since nothing
 * between the page and its own backend can drop the stream.
 */
export class DemoEventSource extends EventTarget {
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  private readonly controller = new AbortController();

  constructor(path: string) {
    super();
    void this.read(path);
  }

  close(): void {
    this.controller.abort();
  }

  private async read(path: string): Promise<void> {
    try {
      const res = await demoFetch(path, { signal: this.controller.signal });
      if (!res.ok || !res.body) throw new Error(`Event stream failed (${res.status}).`);
      this.onopen?.(new Event("open"));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let end: number;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          this.dispatchBlock(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
      }
    } catch {
      if (!this.controller.signal.aborted) this.onerror?.(new Event("error"));
    }
  }

  private dispatchBlock(block: string): void {
    let type = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) this.dispatchEvent(new MessageEvent(type, { data: data.join("\n") }));
  }
}

/** Saves the run's report from the in-page backend, since a link cannot reach it. */
export async function downloadDemoReport(path: string): Promise<void> {
  const res = await demoFetch(path);
  if (!res.ok) return;
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: "senfoni-report.md" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
