import { DEMO, demoFetch } from "./demo/client";
import type { ApiError, Plan, PlanResponse, ProviderMode, RunCreatedResponse } from "../../shared/schemas";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorFrom(body: unknown, status: number): ApiRequestError {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as ApiError).error;
    if (error && typeof error.message === "string") {
      return new ApiRequestError(error.message, status, error.code);
    }
  }
  return new ApiRequestError(`Request failed (${status}).`, status);
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await (DEMO ? demoFetch(path, init) : fetch(path, init));
  } catch {
    throw new ApiRequestError("API not reachable.", 0);
  }
  const body = await readBody(res);
  if (!res.ok) throw errorFrom(body, res.status);
  return body as T;
}

export function getHealth(): Promise<{ ok: boolean; mode: ProviderMode; olostep?: boolean }> {
  return send("/api/health");
}

export function generatePlan(goal: string): Promise<PlanResponse> {
  return send("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal }),
  });
}

export function startRun(goal: string, plan: Plan): Promise<RunCreatedResponse> {
  return send("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ goal, plan }),
  });
}
