// Phase 2.4 Decision 1: unit test evidence is produced by the orchestrator from a real test run.
// No agent, flag or LLM output can create it. Shared by the engine (dispatch gates) and readiness.
export type UnitScope = "backend" | "frontend";
export const UNIT_SCOPES: readonly UnitScope[] = ["backend", "frontend"];
export const UNIT_FRAMEWORKS = ["node-test", "jest-json"] as const;
export const UNIT_EXECUTABLES = ["node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pytest", "dotnet", "go", "cargo", "mvn", "gradle"] as const;
export const unitEvidenceName = (scope: UnitScope) => `unit-test-evidence-${scope}.json`;

export interface UnitTestCommand {
  framework: (typeof UNIT_FRAMEWORKS)[number];
  command: string[]; // argv, never a shell string
  cwd?: string; // relative to the project directory
  timeoutMs: number;
}

export interface UnitEvidence {
  projectId: string;
  runId: string;
  requirementVersion: string;
  taskId: string;
  scope: UnitScope;
  command: string[];
  cwd: string;
  framework: string;
  exitCode: number | null;
  testCount: number;
  passed: number;
  failed: number;
  skipped: number;
  artifactRef: string;
  artifactHash: string;
  sourceHash: string;
  targetBuild: string | null;
  status: "VERIFIED" | "FAILED" | "UNVERIFIED" | "TIMEOUT" | "BLOCKED";
  reason?: string;
  finishedAt: string;
}

export function validUnitTestCommand(value: unknown): value is UnitTestCommand {
  const item = value as UnitTestCommand | null;
  if (!item || typeof item !== "object" || !(UNIT_FRAMEWORKS as readonly unknown[]).includes(item.framework) ||
      !Array.isArray(item.command) || !item.command.length || item.command.length > 20 ||
      !item.command.every(arg => typeof arg === "string" && arg.length > 0 && arg.length <= 200 && !/[\u0000-\u001f]/.test(arg)) ||
      !(UNIT_EXECUTABLES as readonly string[]).includes(item.command[0]) ||
      !Number.isSafeInteger(item.timeoutMs) || item.timeoutMs < 1000 || item.timeoutMs > 1_800_000) return false;
  if (item.cwd !== undefined && (typeof item.cwd !== "string" || /^([a-zA-Z]:|[\\/])/.test(item.cwd) ||
      item.cwd.split(/[\\/]/).includes(".."))) return false;
  return true;
}

export function validUnitTests(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([scope, command]) => (UNIT_SCOPES as readonly string[]).includes(scope) && validUnitTestCommand(command));
}

/** Scopes that must carry verified evidence. A disabled unit task or disabled role is out of scope. */
export function requiredUnitScopes(enabled: Partial<Record<string, boolean>>, disabled: Iterable<string>): UnitScope[] {
  const off = new Set(disabled);
  return UNIT_SCOPES.filter(scope => enabled[scope] && !off.has(`${scope}-unit`));
}

export interface UnitExpectation {
  projectId?: string;
  runId?: string;
  requirementVersion?: string;
  scope?: UnitScope;
  sourceHash?: string;
  targetBuild?: string;
}

/** Why evidence is not acceptable, or undefined when it is VERIFIED for this expectation. */
export function unitEvidenceProblem(content: string | undefined, expected: UnitExpectation = {}): string | undefined {
  if (!content) return "Missing unit test evidence";
  let item: Partial<UnitEvidence>;
  try { item = JSON.parse(content); } catch { return "Invalid unit test evidence"; }
  if (!item || typeof item !== "object") return "Invalid unit test evidence";
  if (item.status !== "VERIFIED") return item.reason ?? `Unit test evidence is ${item.status ?? "invalid"}`;
  const counts = [item.testCount, item.passed, item.failed, item.skipped];
  if (item.exitCode !== 0 || !counts.every(n => Number.isSafeInteger(n) && n! >= 0) ||
      item.testCount! < 1 || item.passed! < 1 || item.failed !== 0 || item.passed! + item.skipped! > item.testCount!) {
    return "Unit test evidence has no executed passing tests";
  }
  if (typeof item.artifactRef !== "string" || !item.artifactRef || !/^[a-f0-9]{64}$/.test(String(item.artifactHash)) ||
      !/^[a-f0-9]{64}$/.test(String(item.sourceHash)) || !Array.isArray(item.command) || !item.command.length ||
      !(UNIT_SCOPES as readonly unknown[]).includes(item.scope) || item.taskId !== `${item.scope}-unit`) return "Invalid unit test evidence";
  if ((expected.scope && item.scope !== expected.scope) || (expected.projectId && item.projectId !== expected.projectId) ||
      (expected.runId && item.runId !== expected.runId)) return "Unit test evidence belongs to another run or scope";
  if (expected.requirementVersion && item.requirementVersion !== expected.requirementVersion) return "Unit test evidence is for another requirement revision";
  if (expected.sourceHash && item.sourceHash !== expected.sourceHash) return "Unit test evidence is for another source";
  if (expected.targetBuild && item.targetBuild && item.targetBuild !== expected.targetBuild) return "Unit test evidence is for another build";
  return undefined;
}
