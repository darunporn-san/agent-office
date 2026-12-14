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
}

export const statusMeta: Record<ProjectStatus, { label: string }> = {
  running: { label: "Running" },
  approval: { label: "Awaiting Approval" },
  completed: { label: "Completed" },
  draft: { label: "Draft" },
};

export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 500;
