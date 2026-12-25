import { existsSync } from "node:fs";
import path from "node:path";
import { RUN_ID_PATTERN, runDir, runsRoot } from "../src/lib/runner.ts";
import type { RoleKey } from "./types.ts";
import { QA_TASKS } from "../src/data/qa.ts";

function findProjectRoot(): string {
  if (process.env.AGENT_OFFICE_ROOT) return path.resolve(process.env.AGENT_OFFICE_ROOT);
  const candidates = [
    process.cwd(),
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), "..") : "",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (
      existsSync(path.join(candidate, "package.json")) &&
      existsSync(path.join(candidate, "agent-config", "shared-rules.md"))
    ) {
      return candidate;
    }
  }
  return process.cwd();
}

export const PROJECT_ROOT = findProjectRoot();
export const SCHEMA_FILE = path.join(PROJECT_ROOT, "schemas", "agent-handoff.schema.json");
export const AGENT_STATE_SCRIPT = path.join(PROJECT_ROOT, "scripts", "agent-state.mjs");

const ARTIFACT_NAMES: Record<RoleKey, string[]> = {
  ba: ["requirements.json"],
  sa: ["architecture.json", "implementation-plan.json", "openapi.yaml"],
  "ux-ui": ["design-spec.json"],
  backend: ["backend-result.json", "changed-files.json"],
  frontend: ["frontend-result.json", "changed-files.json"],
  reviewer: ["review-report.json"],
  tester: [...new Set([...QA_TASKS.flatMap(task => task.outputArtifacts), "test-cases.json", "bug-report.json"])],
  devops: ["deployment-report.json"],
};

export function assertSafeRunId(runId: string): void {
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new Error(`invalid run id: ${runId} (ต้องเป็น a-z0-9 และขีดกลาง ยาว 3-41 ตัว)`);
  }
}

export function assertInsideRunsRoot(target: string): void {
  const root = `${runsRoot()}${path.sep}`;
  const resolved = path.resolve(target);
  if (resolved !== runsRoot() && !resolved.startsWith(root)) {
    throw new Error(`path อยู่นอก runs root: ${target}`);
  }
}

export function resolveRunDir(runId: string): string {
  assertSafeRunId(runId);
  const dir = runDir(runId);
  assertInsideRunsRoot(dir);
  return dir;
}

export function officeDir(dir: string): string {
  return path.join(dir, ".agent-office");
}

export function contextDir(dir: string): string {
  return path.join(officeDir(dir), "context");
}

export function handoffsDir(dir: string): string {
  return path.join(officeDir(dir), "handoffs");
}

export function artifactsDir(dir: string): string {
  return path.join(officeDir(dir), "artifacts");
}

export function agentDefinitionsDir(dir: string): string {
  return path.join(officeDir(dir), "agent-definitions");
}

export function expectedArtifacts(role: RoleKey): string[] {
  return ARTIFACT_NAMES[role];
}

export function agentDefinitionPath(role: RoleKey): string {
  return path.join(PROJECT_ROOT, ".claude", "agents", `${role}.md`);
}

export function sharedRulesPath(): string {
  return path.join(PROJECT_ROOT, "agent-config", "shared-rules.md");
}

export function teamConfigPath(): string {
  return process.env.AGENT_TEAM_CONFIG
    ? path.resolve(process.env.AGENT_TEAM_CONFIG)
    : path.join(PROJECT_ROOT, "agent-config", "team.json");
}

export function tokenBudgetsPath(): string {
  return path.join(PROJECT_ROOT, "agent-config", "token-budgets.json");
}
