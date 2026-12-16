import type { BaModel } from "../src/config/agents.ts";

export const ROLE_KEYS = [
  "ba",
  "sa",
  "ux-ui",
  "backend",
  "frontend",
  "reviewer",
  "tester",
  "devops",
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  ba: "BA",
  sa: "SA",
  "ux-ui": "UX/UI",
  backend: "Backend",
  frontend: "Frontend",
  reviewer: "Reviewer",
  tester: "Tester",
  devops: "DevOps",
};

export type HandoffStatus =
  | "completed"
  | "failed"
  | "blocked"
  | "needs_clarification"
  | "changes_required"
  | "skipped"
  | "cancelled";

export interface HandoffArtifact {
  name: string;
  path: string;
  mediaType: string;
  content?: string;
}

export interface Handoff {
  projectId: string;
  requirementId: string;
  requirementVersion: string;
  runId: string;
  taskId: string;
  agent: RoleKey;
  status: HandoffStatus;
  summary: string;
  artifacts: HandoffArtifact[];
  changedFiles: Array<{ path: string; changeType: string }>;
  acceptanceCriteria: Array<{ id: string; description: string; status: string }>;
  blockers: Array<{ code: string; message: string; requiredInput?: string }>;
  openQuestions: Array<{ id: string; question: string; blocking: boolean }>;
  nextActions: Array<{ task: string; agent?: string; reason: string }>;
}

export interface AgentRunRequest {
  role: RoleKey;
  stage: string;
  runId: string;
  runDir: string;
  taskId: string;
  prompt: string;
  model: string;
  tools: string;
  sessionId: string;
  timeoutMs: number;
  attempt: number;
  /** path ของไฟล์ JSON สำหรับ --agents ที่ orchestrator สร้างต่อ task */
  agentDefinitionFile?: string;
  /** system prompt ที่ประกอบจาก shared rules + role instructions */
  systemPrompt?: string;
}

export interface CliResult {
  sessionId: string | null;
  durationMs: number | null;
  isError: boolean;
  resultText: string;
  structuredOutput: unknown;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadInputTokens: number | null;
    cacheCreationInputTokens: number | null;
  } | null;
  totalCostUsd: number | null;
  permissionDenials: unknown[];
  raw: unknown;
}

export interface AgentRunResult {
  request: AgentRunRequest;
  exitCode: number | null;
  status: "completed" | "failed" | "timeout" | "cancelled";
  cli: CliResult | null;
  handoff: Handoff | null;
  validationErrors: string[];
  startedAt: string;
  finishedAt: string;
  error?: string;
  retryable?: boolean;
}

export interface WorkflowStage {
  id: string;
  stateStage: string;
  role: RoleKey;
  dependsOn: string[];
  parallelGroup?: string;
  terminal?: boolean;
}

export interface WorkflowOptions {
  runId: string;
  requirementPath: string;
  requirementSnapshotPath?: string;
  projectDir?: string;
  roles: RoleKey[];
  baModel?: BaModel;
  force?: boolean;
  fromStage?: string;
  /** หยุดหลัง stage นี้ (ไม่รัน stage ถัดไป) เช่น "sa" */
  stopAfter?: string;
  autoApprove?: boolean;
  /** requirement เวอร์ชันก่อน สำหรับ BA delta analysis */
  previousRequirementsPath?: string;
  requirementVersion?: string;
}

export interface StageRecord {
  taskId: string;
  status: "completed" | "failed" | "skipped" | "blocked";
  summary: string;
  handoffPath?: string;
  artifactPaths?: string[];
}
