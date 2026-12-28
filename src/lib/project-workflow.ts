import { defaultWorkflow, migrateWorkflow, type WorkflowConfig } from "@/data/workflow";
import { getDb } from "./db";

export function getWorkflow(id: string) {
  const row = getDb().prepare("SELECT workflow, team FROM projects WHERE id = ?").get(id) as { workflow: string | null; team: string } | undefined;
  if (row?.workflow) return migrateWorkflow(JSON.parse(row.workflow));
  // Invalid team data is reported by readiness and admission; it only picks a default mode here.
  const parsed: unknown = JSON.parse(row?.team ?? "{}");
  const team = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const mode = team.frontend && !team.backend ? "frontend-only" : team.backend && !team.frontend ? "api-only" : "full-stack";
  return defaultWorkflow({ mode, projectType: "greenfield" });
}

export function saveWorkflow(id: string, config: WorkflowConfig) {
  const next = { ...config, configVersion: config.configVersion + 1 };
  const result = getDb().prepare(
    "UPDATE projects SET workflow = ? WHERE id = ? AND COALESCE(json_extract(workflow, '$.configVersion'), 0) = ?",
  ).run(JSON.stringify(next), id, config.configVersion);
  return result.changes ? next : null;
}
