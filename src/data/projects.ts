export type ProjectStatus = "running" | "approval" | "completed" | "draft";
export type ProjectArtKind = "cart" | "calendar" | "coins" | "chart" | "generic";

export interface ProjectInfo {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  stage: string;
  agents: string[];
  art: ProjectArtKind;
  path: string;
  isGit: boolean;
  branch: string | null;
  requirementFile: string | null;
  createdAt: number;
}

export interface PathInspection {
  resolved: string;
  exists: boolean;
  isDirectory: boolean;
  isGit: boolean;
  gitRoot: string | null;
  branch: string | null;
  entryCount: number;
  hasRequirement: boolean;
  gitAvailable: boolean;
  usedBy: string | null;
  error: string | null;
}

export interface TeamRole {
  key: string;
  role: string;
  name: string;
  model: string;
  color: string;
  enabled: boolean;
  available?: boolean;
  canExecuteTests?: boolean;
}

export interface RequirementInfo {
  exists: boolean;
  file: string;
  bytes: number;
  lines: number;
  updatedAt: number | null;
  preview: string;
  version?: number;
  versions?: Array<{ version: number; savedAt: number }>;
}

export interface RequirementRunSnapshot {
  projectId?: string;
  workflow?: import("./workflow").WorkflowConfig;
  version: number;
  content: string;
  before?: {
    approved?: boolean;
    version: number;
    content: string;
    report: string;
    artifacts?: Record<string, string>;
    baHandoff?: import("../../orchestrator/types").Handoff;
  };
}

export const REQUIREMENT_RUN_SNAPSHOT = "requirement-input.json";

export const statusMeta: Record<ProjectStatus, { label: string }> = {
  running: { label: "Running" },
  approval: { label: "Awaiting Approval" },
  completed: { label: "Completed" },
  draft: { label: "Draft" },
};

export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 500;
export const REQUIREMENT_MAX_BYTES = 1_000_000;
export const REQUIREMENT_FILE = "requirement.md";
export const PROJECT_DOCUMENTS_DIR = "docs";

export function agentDocumentsPath(roleKey: string): string {
  return `${PROJECT_DOCUMENTS_DIR}/${roleKey}`;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "project";
}
