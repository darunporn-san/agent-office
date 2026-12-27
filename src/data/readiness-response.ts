import type { RoleKey } from "../../orchestrator/types.ts";
import type { Execution, Readiness, ReadinessResult } from "./readiness.ts";
import { TASKS } from "./workflow.ts";

type Reason = ReadinessResult["blockingReasons"][number];
export type TaskReadiness = Omit<ReadinessResult, "status" | "execution" | "stageExecution"> & {
  stageExecutionStatus: Uppercase<Execution> | null;
  agentId: RoleKey;
  readinessStatus: Readiness;
  executionStatus: Uppercase<Execution> | null;
};

export interface AgentReadiness {
  agentId: RoleKey;
  enabled: boolean;
  readinessStatus: Readiness;
  executionStatus: Uppercase<Execution> | null;
  readyTaskCount: number;
  blockedTaskCount: number;
  completedTaskCount: number;
  failedTaskCount: number;
  blockingReasons: Reason[];
  details: string;
}

export interface ReadinessResponse {
  projectId: string;
  snapshotId: string;
  configVersion: number;
  requirementVersion: number | null;
  activeRun: string | null;
  buildEvidence?: "VERIFIED" | "CONFIGURED" | "MISSING" | "AMBIGUOUS";
  canStartRun: boolean;
  blockingReasons: Reason[];
  suggestedActions: string[];
  taskReadiness: Record<string, TaskReadiness>;
  agentReadiness: Record<string, AgentReadiness>;
  executionUnits: { stage: string; taskIds: string[]; canRun: boolean; dispatchBlockers: string[]; dispatchReasons?: Reason[] }[];
}

export function taskDetails(task: TaskReadiness) {
  return [
    [task.readinessStatus, task.executionStatus, task.freshness, task.completionEvidence === "UNVERIFIED" ? "Stage completed · Task evidence unverified" : null].filter(Boolean).join(" · "),
    ...task.blockingReasons.map(reason => reason.message),
    ...task.suggestedActions,
  ].join("\n");
}

export function validReadiness(data: unknown, projectId: string): data is ReadinessResponse {
  const value = data as ReadinessResponse;
  if (!value || value.projectId !== projectId || !value.snapshotId || typeof value.snapshotId !== "string" ||
      !Number.isSafeInteger(value.configVersion) || typeof value.canStartRun !== "boolean" ||
      (value.activeRun !== null && (typeof value.activeRun !== "string" || !/^[a-z0-9][a-z0-9-]{2,40}$/.test(value.activeRun))) ||
      !Array.isArray(value.blockingReasons) || !Array.isArray(value.suggestedActions) ||
      !Array.isArray(value.executionUnits) || !value.executionUnits.every(unit => typeof unit?.stage === "string" &&
        Array.isArray(unit.taskIds) && Array.isArray(unit.dispatchBlockers) && typeof unit.canRun === "boolean" &&
        (!unit.dispatchReasons || Array.isArray(unit.dispatchReasons) && unit.dispatchReasons.every(reason => typeof reason?.message === "string")))) return false;
  if (!value.blockingReasons.every(reason => typeof reason?.message === "string") ||
      !value.suggestedActions.every(action => typeof action === "string") ||
      (value.canStartRun && (value.activeRun || value.blockingReasons.length ||
        !value.executionUnits.some(unit => unit?.canRun === true)))) return false;
  return TASKS.every(({ id, agentId }) => {
    const task = value.taskReadiness?.[id];
    const agent = value.agentReadiness?.[agentId];
    return task?.taskId === id && task.agentId === agentId && typeof task.canRun === "boolean" &&
      ["READY", "DISABLED", "BLOCKED"].includes(task.readinessStatus) &&
      task.canRun === (task.readinessStatus === "READY") &&
      Array.isArray(task.blockingReasons) && task.blockingReasons.every(reason => typeof reason?.message === "string") &&
      Array.isArray(task.suggestedActions) && Array.isArray(task.missingInputs) &&
      Array.isArray(task.missingArtifacts) && Array.isArray(task.waitingForTasks) &&
      agent?.agentId === agentId && typeof agent.details === "string" && typeof agent.enabled === "boolean" &&
      ["READY", "DISABLED", "BLOCKED"].includes(agent.readinessStatus);
  });
}

export function followRunBlocker(data: ReadinessResponse | null, dirty: boolean, loading: boolean, error: boolean) {
  if (data?.activeRun) return "";
  if (dirty) return "บันทึก Workflow ก่อนเริ่มรอบใหม่";
  if (error) return "ตรวจสอบความพร้อมไม่สำเร็จ";
  if (!data || loading) return "กำลังตรวจสอบความพร้อม";
  if (data.canStartRun) return "";
  return [...data.blockingReasons.map(reason => reason.message), ...data.suggestedActions].join("\n") ||
    "ไม่มีงานที่พร้อมเริ่ม";
}
