/**
 * Plan and run event schemas shared by backend and frontend.
 *
 * The Grok provider adds the agent count bounds and available tools to the planner schema.
 * The backend independently checks all limits and graph rules, including client submissions.
 */
import { z } from "zod";

export const ROLES = ["researcher", "analyst", "critic", "writer"] as const;
export const OLOSTEP_LIMIT = 6;
/** Operations a plan may contain, leaving part of OLOSTEP_LIMIT for revisions. */
export const OLOSTEP_PLAN_LIMIT = 4;
export const GROK_TOOLS = ["web_search", "x_search"] as const;
export const OLOSTEP_TOOLS = ["olostep_search", "olostep_scrape", "olostep_crawl", "olostep_batch"] as const;
export const TOOLS = [...GROK_TOOLS, ...OLOSTEP_TOOLS] as const;
export type OlostepTool = (typeof OLOSTEP_TOOLS)[number];
export function isOlostepTool(name: string): name is OlostepTool {
  return OLOSTEP_TOOLS.some((tool) => tool === name);
}
/** answer: the conductor answers the user itself. report: a writer agent writes a document the conductor delivers. */
export const ANSWER_FORMS = ["answer", "report"] as const;

export const PLAN_LIMITS = {
  minAgents: 1,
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

export const OperationSchema = z.strictObject({
  name: z.enum(OLOSTEP_TOOLS),
  query: z.string().describe("Search query for olostep_search, empty otherwise"),
  urls: z.array(z.string()).describe("Public URLs, empty for search or when reading a search dependency"),
});
export type Operation = z.infer<typeof OperationSchema>;

export const AgentSchema = z.object({
  id: z.string().describe("Unique lowercase snake_case id, at most 32 characters, e.g. apple_research"),
  name: z.string().describe("Short display name, 2-4 words, e.g. Apple researcher"),
  role: RoleSchema.describe(
    "researcher gathers facts, analyst compares and derives, critic checks claims and gaps, writer writes the report (report form only)",
  ),
  task: z.string().describe("Self-contained instruction for this agent, 1-2 sentences"),
  expectedOutput: z.string().describe("What this agent returns, one short phrase"),
  tools: z.array(z.enum(GROK_TOOLS)).describe("Grok server tools only. Empty for direct operations."),
  operation: OperationSchema.nullable().optional(),
  dependsOn: z.array(z.string()).describe("Ids of agents whose outputs this agent needs; empty if it can start at once"),
});

export const PlanSchema = z.object({
  name: z.string().describe("Short title for the plan, 2-5 words"),
  answerForm: z
    .enum(ANSWER_FORMS)
    .describe("answer when a direct answer is enough; report only when the goal asks for a document such as a guide or write-up"),
  agents: z.array(AgentSchema),
});

export type Role = z.infer<typeof RoleSchema>;
export type ToolName = z.infer<typeof ToolSchema>;
export type Agent = z.infer<typeof AgentSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type AnswerForm = (typeof ANSWER_FORMS)[number];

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
  /** Planner attempts used: 1–3, including the initial draft. */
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

export const RunRequestSchema = z.object({ goal: PlanRequestSchema.shape.goal, plan: z.unknown() });

export interface RunCreatedResponse {
  runId: string;
}

export interface ApiError {
  error: { code: ErrorCode; message: string };
}

// ---- Run events ------------------------------------------------------------

export const SourceSchema = z.object({ url: z.string(), title: z.string().optional() });
export type Source = z.infer<typeof SourceSchema>;

const ErrorInfoSchema = z.object({ code: z.string(), message: z.string() });

export const SendBackNoteSchema = z.object({ agentId: z.string(), note: z.string() });
export type SendBackNote = z.infer<typeof SendBackNoteSchema>;

const eventBase = { runId: z.string(), seq: z.number().int().nonnegative(), at: z.number() };

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({ ...eventBase, type: z.literal("run.started"), mode: z.enum(["grok", "fixture"]), olostepLimit: z.number().optional(), agentIds: z.array(z.string()) }),
  /** attempt is 1, or 2+ when the conductor sent the agent back or its inputs changed. */
  z.object({ ...eventBase, type: z.literal("agent.started"), agentId: z.string(), attempt: z.number().int().positive() }),
  /** The agent will run again; its earlier result is cleared. note is set when the conductor named it. */
  z.object({ ...eventBase, type: z.literal("agent.reset"), agentId: z.string(), note: z.string().optional() }),
  z.object({
    ...eventBase,
    type: z.literal("agent.toolStarted"),
    agentId: z.string(),
    callId: z.string(),
    tool: ToolSchema,
    query: z.string(),
  }),
  z.object({
    ...eventBase,
    type: z.literal("agent.searched"),
    callId: z.string().optional(),
    issue: z.string().optional(),
    rejected: z.boolean().optional(),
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
  z.object({ ...eventBase, type: z.literal("conductor.closing"), round: z.number().int().positive() }),
  z.object({ ...eventBase, type: z.literal("conductor.sentBack"), round: z.number().int().positive(), notes: z.array(SendBackNoteSchema) }),
  z.object({ ...eventBase, type: z.literal("answer.delta"), text: z.string() }),
  /** Streamed answer text is dropped because the conductor called a tool after writing it. */
  z.object({ ...eventBase, type: z.literal("answer.discarded") }),
  z.object({ ...eventBase, type: z.literal("answer.created"), from: z.enum(["conductor", "writer"]), bytes: z.number().int() }),
  z.object({ ...eventBase, type: z.literal("run.succeeded") }),
  z.object({ ...eventBase, type: z.literal("run.failed"), error: ErrorInfoSchema }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventType = RunEvent["type"];
