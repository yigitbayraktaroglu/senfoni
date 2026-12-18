/**
 * Plan and run event schemas shared by backend and frontend.
 *
 * The plan schema is also sent to Grok as the planner's strict JSON schema, so it only
 * describes shape and types. Limits such as ID format, agent count and graph rules are
 * checked by the backend validator, which returns readable errors for the model to fix.
 */
import { z } from "zod";

export const ROLES = ["researcher", "analyst", "critic", "writer"] as const;
export const TOOLS = ["web_search", "x_search"] as const;

export const PLAN_LIMITS = {
  minAgents: 2,
  maxAgents: 6,
  /** Lowercase snake_case, starts with a letter. */
  idPattern: /^[a-z][a-z0-9_]{0,31}$/,
  maxNameLength: 48,
  maxTaskLength: 600,
  maxExpectedOutputLength: 300,
  maxGoalLength: 1000,
} as const;

export const RoleSchema = z.enum(ROLES);
export const ToolSchema = z.enum(TOOLS);

export const AgentSchema = z.object({
  id: z.string().describe("Unique lowercase snake_case id, at most 32 characters, e.g. apple_research"),
  name: z.string().describe("Short display name, 2-4 words, e.g. Apple researcher"),
  role: RoleSchema.describe(
    "researcher gathers facts, analyst compares and derives, critic checks claims and gaps, writer writes the final report",
  ),
  task: z.string().describe("Self-contained instruction for this agent, 1-2 sentences"),
  expectedOutput: z.string().describe("What this agent returns, one short phrase"),
  tools: z.array(ToolSchema).describe("Only the tools this agent needs; empty if it only works from its inputs"),
  dependsOn: z.array(z.string()).describe("Ids of agents whose outputs this agent needs; empty if it can start at once"),
});

export const PlanSchema = z.object({
  name: z.string().describe("Short title for the plan, 2-5 words"),
  finalAgentId: z.string().describe("Id of the single final agent that writes the report"),
  agents: z.array(AgentSchema),
});

export type Role = z.infer<typeof RoleSchema>;
export type ToolName = z.infer<typeof ToolSchema>;
export type Agent = z.infer<typeof AgentSchema>;
export type Plan = z.infer<typeof PlanSchema>;

/** A plan that passed validation, with the graph facts the UI needs. */
export interface ValidatedPlan {
  plan: Plan;
  /** Agent ids in a valid execution order. */
  order: string[];
  /** Longest dependency chain above each agent: 0 for agents with no dependencies. */
  depths: Record<string, number>;
}

// ---- API ----------------------------------------------------------------

export type ProviderMode = "grok" | "fixture";

export const PlanRequestSchema = z.object({
  goal: z.string().trim().min(1, "Enter a goal.").max(PLAN_LIMITS.maxGoalLength, "The goal is too long."),
});
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export interface PlanResponse extends ValidatedPlan {
  mode: ProviderMode;
  /** Planner attempts used: 1, or 2 after a correction. */
  attempts: number;
}

export type ErrorCode =
  | "BAD_REQUEST"
  | "PLAN_INVALID"
  | "PLAN_TIMEOUT"
  | "PROVIDER_ERROR"
  | "RUN_ACTIVE"
  | "REPORT_NOT_READY"
  | "NOT_FOUND"
  | "INTERNAL";

export const RunRequestSchema = z.object({ plan: z.unknown() });

export interface RunCreatedResponse {
  runId: string;
}

export interface ApiError {
  error: { code: ErrorCode; message: string };
}

// ---- Run events (Phase 2) -------------------------------------------------

export const SourceSchema = z.object({ url: z.string(), title: z.string().optional() });
export type Source = z.infer<typeof SourceSchema>;

const ErrorInfoSchema = z.object({ code: z.string(), message: z.string() });

const eventBase = { runId: z.string(), seq: z.number().int().nonnegative(), at: z.number() };

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({ ...eventBase, type: z.literal("run.started"), mode: z.enum(["grok", "fixture"]), agentIds: z.array(z.string()) }),
  z.object({ ...eventBase, type: z.literal("agent.started"), agentId: z.string() }),
  z.object({
    ...eventBase,
    type: z.literal("agent.searched"),
    agentId: z.string(),
    tool: ToolSchema,
    query: z.string(),
    sources: z.array(SourceSchema),
  }),
  z.object({ ...eventBase, type: z.literal("agent.delta"), agentId: z.string(), text: z.string() }),
  z.object({
    ...eventBase,
    type: z.literal("agent.succeeded"),
    agentId: z.string(),
    output: z.string(),
    sources: z.array(SourceSchema),
  }),
  z.object({ ...eventBase, type: z.literal("agent.failed"), agentId: z.string(), error: ErrorInfoSchema }),
  z.object({
    ...eventBase,
    type: z.literal("agent.skipped"),
    agentId: z.string(),
    reason: z.enum(["dependency_failed", "run_timeout"]),
    /** The failed agent, when reason is dependency_failed. */
    blockedBy: z.string().optional(),
  }),
  z.object({ ...eventBase, type: z.literal("report.created"), bytes: z.number().int() }),
  z.object({ ...eventBase, type: z.literal("run.succeeded") }),
  z.object({ ...eventBase, type: z.literal("run.failed"), error: ErrorInfoSchema }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventType = RunEvent["type"];
