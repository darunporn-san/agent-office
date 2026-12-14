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
}

export interface RequirementInfo {
  exists: boolean;
  file: string;
  bytes: number;
  lines: number;
  updatedAt: number | null;
  preview: string;
}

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

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "project";
}
