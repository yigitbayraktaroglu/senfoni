import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { Operation } from "../../shared/schemas";
import { ProviderError, type WorkEmit, type WorkInput, type WorkResult } from "./provider";

export function isJob(name: string) {
  return name === "olostep_batch" || name === "olostep_crawl";
}

// Parallel searches took 9 to over 12 s in a live run. Stay below the 45 s agent timeout.
export const SYNC_TIMEOUT_MS = 30_000;
export const MAX_PAGES = 3;
export const MAX_QUERY_LENGTH = 400;
const MAX_CHARS = 9_000;
const webUrl = z.string().max(2048).refine((value) => {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, "");
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password &&
      !url.port && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) && !/\.(local|localhost|internal|lan|home)$/.test(host);
  } catch {
    return false;
  }
});
/** Validate fixed arguments in the plan and again after resolving search results. */
export function operationError({ name, query, urls }: Operation, fromSearch = false): string | undefined {
  if (name === "olostep_search") {
    const issues: string[] = [];
    if (query.trim().split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length < 2) {
      issues.push("Set operation.query to the actual search terms, at least two words.");
    }
    if (query.length > MAX_QUERY_LENGTH) issues.push("Shorten operation.query to " + MAX_QUERY_LENGTH + " characters or fewer.");
    if (urls.length) issues.push("Search requires operation.urls=[]. Use a read operation for known URLs.");
    if (fromSearch) issues.push("Search requires dependsOn=[]. For research based on earlier results, use a Grok worker with web_search.");
    return issues.length ? issues.join(" ") : undefined;
  }
  if (query) return "Only Search accepts a query.";
  if (fromSearch) return urls.length ? "Use fixed URLs or a search dependency, never both." : undefined;
  if (name === "olostep_batch" ? urls.length < 2 || urls.length > MAX_PAGES : urls.length !== 1) {
    return name === "olostep_batch" ? "Batch needs 2–3 URLs." : "Scrape and Crawl need exactly one URL.";
  }
  if (urls.some((url) => !webUrl.safeParse(url).success)) return "Use public HTTP(S) URLs without credentials.";
  if (new Set(urls.map((url) => new URL(url).href)).size !== urls.length) return "Use distinct URLs.";
}

export type OlostepExecutor = (operation: Operation, signal: AbortSignal) => Promise<Observation>;

/** A direct node runs once per attempt. It never asks a model to select a tool or interpret its response. */
export async function executeDirect(
  operation: Operation, inputs: WorkInput[], execute: OlostepExecutor | undefined,
  reserve: () => boolean, signal: AbortSignal, emit: WorkEmit,
): Promise<WorkResult> {
  signal.throwIfAborted();
  const { name } = operation;
  const callId = "direct";
  const urls = inputs.length
    ? [...new Set(inputs.flatMap((input) => input.sources.map((s) => s.url)))].slice(0, name === "olostep_batch" ? MAX_PAGES : 1)
    : operation.urls;
  const resolved = { ...operation, urls };
  const query = operation.query || urls.join(", ") || "No upstream URLs";
  const invalid = operationError(operation, inputs.length > 0) ?? operationError(resolved);
  if (!execute || invalid || !reserve()) {
    const issue = invalid ?? (execute ? "Olostep run budget exhausted." : "Olostep is unavailable.");
    emit.searched(name, query, [], { callId, issue, rejected: true });
    throw new ProviderError(issue);
  }
  emit.toolStarted?.(name, query, callId);
  const { results, error } = await execute(resolved, signal);
  signal.throwIfAborted();
  const sources = results.map(({ url, title }) => ({ url, title }));
  const issue = error ?? (!results.length ? "Olostep returned no results." : undefined);
  emit.searched(name, query, sources, { callId, issue });
  if (!results.length) throw new ProviderError(issue!);
  const sections = results.map(({ url, text, title }) => [title, url, text].filter(Boolean).join("\n\n"));
  const output = [issue, ...sections].filter(Boolean).join("\n\n---\n\n");
  emit.delta(output);
  return { output, sources };
}

const job = z.object({ id: z.string().regex(/^[\w-]+$/), status: z.string().optional() });
const item = z.object({ url: z.string(), retrieve_id: z.string().nullish() });
const markdown = z.object({ markdown_content: z.string().trim().min(1) });
const links = z.object({ result: z.object({ links: z.array(z.object({
  url: z.string(), title: z.string().nullish(), description: z.string().nullish(),
})) }) });
export interface Evidence { url: string; title?: string; text: string }
export interface Observation { results: Evidence[]; error?: string }

export function createOlostepExecutor(key: string): OlostepExecutor {
  return async (operation, signal) => {
    const start = performance.now();
    const result = await runOlostep(operation, key, signal);
    const elapsed = ((performance.now() - start) / 1000).toFixed(1);
    console.log(`[${operation.name}] ${elapsed}s, ${result.results.length} results` + (result.error ? `, ${result.error}` : ""));
    return result;
  };
}

async function runOlostep(operation: Operation, key: string, parent: AbortSignal): Promise<Observation> {
  const { name, urls } = operation;
  const query = operation.query || urls[0]!;
  const invalid = operationError(operation);
  if (invalid) return { results: [], error: invalid };
  const asyncJob = isJob(name);
  const signal = AbortSignal.any([parent, AbortSignal.timeout(asyncJob ? 85_000 : SYNC_TIMEOUT_MS)]);
  const failure = (error: string): Observation => ({ results: [], error });

  async function api(path: string, body?: object): Promise<unknown> {
    signal.throwIfAborted();
    const res = await fetch("https://api.olostep.com/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      redirect: "error", signal, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error("Olostep HTTP " + res.status);
    return res.json();
  }

  try {
    parent.throwIfAborted();
    if (name === "olostep_search") {
      const response = links.parse(await api("searches", { query, limit: 5 }));
      const results = response.result.links.filter((l) => webUrl.safeParse(l.url).success).slice(0, 5)
        .map((l) => ({ url: l.url, title: l.title?.slice(0, 200), text: (l.description ?? "").slice(0, 800) }));
      return { results };
    }
    if (name === "olostep_scrape") {
      const response = z.object({ result: markdown }).parse(await api("scrapes", { url_to_scrape: query, formats: ["markdown"] }));
      return { results: [{ url: query, text: response.result.markdown_content.slice(0, MAX_CHARS) }] };
    }

    const crawl = name === "olostep_crawl";
    const path = crawl ? "crawls" : "batches";
    const created = job.parse(await api(path, crawl
      ? { start_url: query, max_pages: MAX_PAGES, max_depth: 1, include_external: false, include_subdomain: false,
          scrape_options: { formats: ["markdown"] } }
      : { items: urls.map((url, i) => ({ url, custom_id: String(i) })) }));
    const resource = path + "/" + created.id;
    let status = created.status;
    while (status !== "completed") {
      if (["failed", "cancelled", "canceled", "expired"].includes(status ?? "")) return failure("Job failed.");
      await sleep(2000, undefined, { signal });
      status = z.object({ status: z.string() }).parse(await api(resource)).status;
    }

    const list = crawl ? "pages" : "items";
    const entries = z.record(z.string(), z.unknown()).parse(await api(resource + "/" + list));
    const pages = z.array(item).parse(entries[list]).slice(0, MAX_PAGES);
    const reads = await Promise.allSettled(pages.map(async ({ url, retrieve_id }) => {
      if (!retrieve_id || !webUrl.safeParse(url).success) throw new Error("Unavailable page");
      const content = await api("retrieve?retrieve_id=" + encodeURIComponent(retrieve_id) + "&formats=markdown");
      return { url, text: markdown.parse(content).markdown_content.slice(0, MAX_CHARS / MAX_PAGES) };
    }));
    parent.throwIfAborted();
    const results = reads.flatMap((read) => read.status === "fulfilled" ? [read.value] : []);
    if (!results.length) return failure("No readable pages returned.");
    return { results, ...(results.length < (crawl ? pages.length : urls.length) ? { error: "Partial results." } : {}) };
  } catch (error) {
    parent.throwIfAborted();
    if (signal.aborted) return failure("Timed out. Do not resubmit the job.");
    return failure(error instanceof Error && /^Olostep HTTP \d{3}$/.test(error.message) ? error.message : "No usable response.");
  }
}
