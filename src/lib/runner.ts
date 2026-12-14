import path from "node:path";

export const RUN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,40}$/;

export function runsRoot(): string {
  return process.env.AGENT_RUNS_DIR
    ? path.resolve(process.env.AGENT_RUNS_DIR)
    : path.resolve(process.cwd(), "..", "agent-runs");
}

export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

export function runDir(runId: string): string {
  if (!RUN_ID_PATTERN.test(runId)) throw new Error("invalid run id");
  return path.join(runsRoot(), runId);
}

export function stateFile(runId: string): string {
  return path.join(runDir(runId), ".agent-office", "state.json");
}

export function approvalFile(runId: string): string {
  return path.join(runDir(runId), ".agent-office", "approval.json");
}