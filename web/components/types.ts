export type Project = { id: string; name: string; workspace: string };
export type Workspace = { id: string; name: string; role: string; dailyLimit: number; demo: boolean; projects: Project[] };
export type Session = { user: { id: string; email: string }; workspaces: Workspace[] };
export type Server = { id: string; name: string; transport: string; endpoint: string; trustedReadTools?: string[]; health?: string; checkedAt?: string };
export type Fault = { target: string; kind: string; phase: string; probability: number; limit: number; delayMs?: number };
export type Assertion = { kind: string; value: string };
export type Scenario = { id?: string; fixtureId?: string; name: string; description: string; task: string; seed: number; playbook: string; faults: Fault[]; assertions: Assertion[] };
export type Suite = { id: string; name: string; cases: Scenario[] };
export type ProjectView = {
  project: Project; servers: Server[]; scenarios: Scenario[]; suites: Suite[];
  profiles: string[]; providers: Record<string, boolean>; faultKinds: string[]; checkKinds: string[];
};
export type RunConfig = {
  scenarioId?: string; scenario?: Scenario; task?: string; system?: string; provider: string; model: string;
  fallbackProvider?: string; fallbackModel?: string; maxIterations?: number; maxTokens?: number; timeoutSeconds?: number;
  retries?: number; serverIds?: string[] | null; allowedTools?: string[]; deniedTools?: string[];
  estimatedUsdPerMillionInput?: number; estimatedUsdPerMillionOutput?: number; replayOf?: string;
};
export type TraceEvent = { seq: number; at: string; kind: string; label: string; tool?: string; latencyMs?: number; data?: unknown };
export type Check = Assertion & { passed: boolean; detail: string };
export type Run = {
  id: string; status: string; config: RunConfig; created: string; durationMs: number; inputTokens: number;
  outputTokens: number; costUsd?: number; modelVersion?: string; events: TraceEvent[] | null;
  checks: Check[] | null; output?: string; error?: string;
};
export type Stats = {
  total: number; succeeded: number; failed: number; cancelled: number; averageMs: number; p95Ms: number;
  toolErrors: Record<string, number>; faultRuns: number; recovered: number; policyDenials: number;
  regressions: number; tokens: number; costUsd: number | null; activity: Record<string, number>;
};
export type Tool = { name: string; description?: string; inputSchema: unknown; outputSchema?: unknown };
export type Catalog = { protocol: string; tools: Tool[]; resources: { name: string; uri: string }[]; prompts: { name: string; description?: string }[] };
export type Audit = { actor: string; action: string; target: string; at: string };


export type ExperimentSummary = {
  id: string;
  created: string;
  scenario: string;
  provider: string;
  model: string;
  connectedStatus: string;
  baselineStatus: string;
};
export type ExperimentArm = {
  id: string;
  status: string;
  modelVersion?: string;
  output?: string;
  error?: string;
  checks: Check[] | null;
  toolRequests: number;
  toolResponses: number;
  durationMs: number;
  tokens: number;
  costUsd?: number;
};
export type ExperimentResult = ExperimentSummary & { connected: ExperimentArm; baseline: ExperimentArm };
