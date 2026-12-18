import { useEffect, useEffectEvent, useState } from "react";
import { RunEventSchema, type RunEvent, type RunEventType } from "../../shared/schemas";
import { applyEvent, initialRunState, type RunState } from "../../shared/runState";
import { DEMO, DemoEventSource } from "./demo/client";

/** Every event type, from the schema, so a new event cannot be missed here. */
const EVENT_TYPES: RunEventType[] = RunEventSchema.options.map((option) => option.shape.type.value);

/**
 * Opens the run's event stream and folds it with the shared reducer.
 * The browser retries a dropped EventSource on its own and sends Last-Event-ID.
 */
export function useRunStream(runId: string | null, agentIds: readonly string[], onCue: (event: RunEvent) => void) {
  const cue = useEffectEvent(onCue);
  const [state, setState] = useState<RunState | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const idsKey = agentIds.join("\n");

  useEffect(() => {
    if (!runId) {
      setState(null);
      setConnectionError(null);
      return;
    }

    const ids = idsKey ? idsKey.split("\n") : [];
    setState(initialRunState(runId, ids));
    setConnectionError(null);

    const path = `/api/runs/${encodeURIComponent(runId)}/events`;
    const source = DEMO ? new DemoEventSource(path) : new EventSource(path);
    let terminal = false;
    let lastSeq = -1;

    const onEvent = (ev: Event) => {
      if (!(ev instanceof MessageEvent) || typeof ev.data !== "string") return;
      let json: unknown;
      try {
        json = JSON.parse(ev.data);
      } catch {
        return;
      }
      const parsed = RunEventSchema.safeParse(json);
      if (!parsed.success || parsed.data.runId !== runId || parsed.data.seq <= lastSeq) return;
      lastSeq = parsed.data.seq;
      cue(parsed.data);
      setState((current) => (current ? applyEvent(current, parsed.data) : current));
      if (parsed.data.type === "run.succeeded" || parsed.data.type === "run.failed") {
        // The server ends the stream here; without close() the browser reconnects every few seconds.
        terminal = true;
        source.close();
        setConnectionError(null);
      }
    };

    for (const type of EVENT_TYPES) source.addEventListener(type, onEvent);
    source.onopen = () => {
      if (!terminal) setConnectionError(null);
    };
    source.onerror = () => {
      if (terminal) return;
      setConnectionError("Lost the live connection. Retrying.");
    };

    return () => source.close();
  }, [runId, idsKey]);

  // Right after runId changes, state still holds the previous run until the effect resets it.
  const current = state && state.runId === runId ? state : null;
  return { state: current, connectionError: current ? connectionError : null };
}
