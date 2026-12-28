import { QA_TASKS, qaById, defaultQaTasks, type QaSettings } from "./qa.ts";
import type { RoleKey } from "../../orchestrator/types";
import { validUnitTests, type UnitScope, type UnitTestCommand } from "./unit-evidence.ts";

export type Point = { x: number; y: number };
export type Task = {
  id: string;
  taskId?: string;
  taskCategory?: string;
  requiredArtifacts?: string[];
  agentId: RoleKey;
  taskName: string;
  stage: string;
  dependencies: string[];
  outputArtifacts: string[];
  lane: number;
};

const task = (id: string, agentId: RoleKey, taskName: string, stage: string, lane: number,
  dependencies: string[], ...outputArtifacts: string[]): Task =>
  ({ id, agentId, taskName, stage, lane, dependencies, outputArtifacts });

export const TASKS = [
  task("analysis", "ba", "Requirement Analysis", "ba", 2, [], "requirements.json"),
  task("criteria", "ba", "Acceptance Criteria", "ba", 2, ["analysis"], "requirements.json"),
  task("system", "sa", "System Design", "sa", 1, ["criteria"], "architecture.json", "implementation-plan.json"),
  task("contract", "sa", "API Contract", "sa", 1, ["system"], "openapi.yaml"),
  task("database", "sa", "Database Design", "sa", 0, ["system"], "architecture.json"),
  task("flow", "ux-ui", "User Flow", "ux-ui", 3, ["criteria"], "design-spec.json"),
  task("design", "ux-ui", "UI Design", "ux-ui", 3, ["flow"], "design-spec.json"),
  task("api", "backend", "API Development", "backend", 1, ["contract"]),
  task("db", "backend", "Database Implementation", "backend", 0, ["database"]),
  task("backend-unit", "backend", "Unit Testing", "backend", 0, ["api", "db"]),
  task("ui", "frontend", "UI Development", "frontend", 3, ["design"]),
  task("integration", "frontend", "API Integration", "frontend", 2, ["ui", "contract"]),
  task("frontend-unit", "frontend", "Unit Testing", "frontend", 3, ["ui", "integration"]),
  task("review", "reviewer", "Code Review", "review", 1, ["backend-unit", "frontend-unit"], "review-report.json"),
  task("security", "reviewer", "Security Review", "review", 2, ["backend-unit", "frontend-unit"], "review-report.json"),
  task("environment", "devops", "Environment Setup", "devops", 5, ["system"], "environment.json"),
  task("ci", "devops", "CI/CD Configuration", "devops", 5, ["environment"], "ci-config.json"),
  ...QA_TASKS,
];

export const taskById = new Map(TASKS.map((node) => [node.id, node]));
export const WIDTH = 166;
export const HEIGHT = 92;
export const COLUMNS = 12;
export const WORLD = { width: COLUMNS * 220 + 32, height: 6 * 126 + 24 };

export function autoLayout() {
  const positions: Record<string, Point> = {};
  const columns = new Map<string, number>();
  const occupied = new Set<string>();
  for (const node of TASKS) {
    let column = Math.max(0, ...node.dependencies.map((id) => columns.get(id)! + 1));
    if (node.id === "regression" || node.id === "analytics-test") column = Math.max(column, 7);
    while (occupied.has(column + ":" + node.lane)) column++;
    occupied.add(column + ":" + node.lane);
    columns.set(node.id, column);
    positions[node.id] = { x: 20 + column * 220, y: 20 + node.lane * 126 };
  }
  return positions;
}

export interface WorkflowConfig {
  qa?: QaSettings;
  configVersion: number;
  disabled: string[];
  positions: Record<string, Point>;
  dependencies: Record<string, string[]>;
  /** Trusted per-project unit test commands (Phase 2.4). Never taken from requirements or artifacts. */
  unitTests?: Partial<Record<UnitScope, UnitTestCommand>>;
}

export function defaultWorkflow(qa?: QaSettings): WorkflowConfig {
  const allowed = defaultQaTasks(qa?.mode ?? "full-stack");
  return {
    qa, configVersion: 0, disabled: QA_TASKS.filter((t) => !allowed.includes(t.id)).map(t => t.id), positions: autoLayout(),
    dependencies: Object.fromEntries(TASKS.map((node) => [node.id, node.dependencies])),
  };
}

export function validWorkflow(value: unknown): value is WorkflowConfig {
  const config = value as WorkflowConfig;
  if (!config || !Number.isSafeInteger(config.configVersion) || config.configVersion < 0 ||
      !Array.isArray(config.disabled) || !config.disabled.every((id) => taskById.has(id)) ||
      !config.positions || !config.dependencies || typeof config.dependencies !== "object" ||
      Array.isArray(config.dependencies) || !Object.keys(config.dependencies).every((id) => taskById.has(id))) return false;
  if (!validUnitTests(config.unitTests)) return false;
  if (config.qa) {
    const { mode, projectType, targetBuild, environment, targetUrl, approved, requirementVersion } = config.qa;
    if (!["full-stack", "frontend-only", "api-only", "qa-only"].includes(mode) ||
        !["existing", "greenfield"].includes(projectType) || [targetBuild, environment, targetUrl].some(v => v !== undefined && typeof v !== "string")) return false;
    if (approved && (typeof approved !== "object" || Array.isArray(approved) ||
        !Number.isSafeInteger(requirementVersion) || Object.values(approved).some(v => typeof v !== "string"))) return false;
    if (approved && (typeof approved !== "object" || Array.isArray(approved))) return false;
    if (targetUrl) {
      try {
        const url = new URL(targetUrl);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return false;
      } catch { return false; }
    }
  }
  return TASKS.every(({ id, dependencies }) => {
    const point = config.positions[id];
    const edges = config.dependencies[id];
    // The template owns the DAG. Reject missing, extra or cyclic links supplied by clients.
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
      point.x >= 0 && point.y >= 0 && point.x <= WORLD.width - WIDTH && point.y <= WORLD.height - HEIGHT &&
      Array.isArray(edges) && edges.length === dependencies.length && edges.every((edge, i) => edge === dependencies[i]);
  });
}

export function taskWarnings(config: WorkflowConfig, enabled: Set<string>, inputs: string[] = [], stages?: Set<string>) {
  const warnings = new Map<string, string>();
  for (const node of TASKS) {
    if (!enabled.has(node.agentId) || config.disabled.includes(node.id) || (stages && !stages.has(node.stage))) continue;
    for (const id of config.dependencies[node.id]) {
      if (qaById.has(node.id) && !stages) {
        const parent = taskById.get(id)!;
        if (!config.disabled.includes(id) && enabled.has(parent.agentId) && !warnings.has(id)) continue;
        const substitutes = [...inputs, ...Object.keys(config.qa?.approved ?? {})];
        const needed = node.requiredArtifacts?.filter(key => parent.outputArtifacts.includes(key));
        if (needed?.length && needed.every(key => substitutes.includes(key))) continue;
        if (node.requiredArtifacts?.every(key => substitutes.includes(key))) continue;
        if ((id === "api" && substitutes.includes("api-ready")) || (id === "ui" && substitutes.includes("ui-ready"))) continue;
        if (node.id === "test-report" || node.id === "retest" || node.id === "automation-test-prep") continue;
        if (id === "criteria" && inputs.includes("requirements.json")) continue;
        if ((id === "flow" || id === "design") && substitutes.includes("design-spec.json")) continue;
        warnings.set(node.id, "รอ " + parent.taskName);
        break;
      }
      const parent = taskById.get(id)!;
      const missing = !enabled.has(parent.agentId) || config.disabled.includes(id) || (stages && !stages.has(parent.stage));
      const hasInput = parent.outputArtifacts.length > 0 && parent.outputArtifacts.every((name) => inputs.includes(name));
      if (warnings.has(id) || (missing && !hasInput)) {
        warnings.set(node.id, "รอ " + parent.taskName);
        break;
      }
    }
  }
  return warnings;
}

const legacyIds: Record<string, string> = {
  functional: "functional-test-cases", "api-cases": "api-test-cases", "ui-cases": "ui-test-cases",
  prepare: "automation-test-prep", e2e: "e2e-test", report: "test-report",
};

// Complete earlier templates, each recorded as its differences from the current template. A stored
// config migrates only if ALL its edges match the current template or exactly one of these.
//  - A: pre-UI-testing "test-report" (evidence: tests/orchestrator/qa-tasks.test.ts).
//  - B: QA execution tasks that also waited on "review" (evidence: a stored project workflow, 2026-12).
// The current template owns the DAG; anything else is invalid, never reset.
export const LEGACY_TEMPLATES: readonly Readonly<Record<string, readonly string[]>>[] = [
  { "test-report": ["regression", "retest", "e2e-test", "functional-test"] },
  {
    "functional-test": ["functional-test-cases", "review"],
    "integration-test": ["integration-test-cases", "review"],
    "e2e-test": ["e2e-test-cases", "review"],
    "analytics-test": ["review"],
    regression: ["review"],
    "test-report": ["regression", "retest", "e2e-test", "functional-test"],
  },
];

function sameEdges(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((edge, index) => edge === b[index]);
}

export function migrateWorkflow(value: unknown): WorkflowConfig {
  if (validWorkflow(value)) return value;
  const old = value as Partial<WorkflowConfig> | null;
  const dependencies = old?.dependencies;
  if (!old || !dependencies ||
      !(Array.isArray(dependencies.functional) || Array.isArray(dependencies["functional-test"])) ||
      !Array.isArray(old.disabled) || typeof old.configVersion !== "number" ||
      !Number.isSafeInteger(old.configVersion) || old.configVersion < 0 ||
      !old.positions || typeof old.positions !== "object") {
    throw new Error("Invalid stored workflow");
  }
  // Only a genuinely legacy config may be migrated: every key is a current or legacy id.
  // Edges are owned by the template and reset on migration. Anything else is invalid input, never silently repaired.
  const known = (id: string) => taskById.has(id) || id in legacyIds;
  if (!Object.keys(dependencies).every(known) || old.disabled.some(id => typeof id !== "string" || !known(id))) {
    throw new Error("Invalid stored workflow");
  }
  const stored = TASKS.filter(node => dependencies[node.id] !== undefined);
  const matches = (overrides: Readonly<Record<string, readonly string[]>>) => stored.every(node =>
    Array.isArray(dependencies[node.id]) && sameEdges(dependencies[node.id], overrides[node.id] ?? node.dependencies));
  if (!matches({}) && !LEGACY_TEMPLATES.some(matches)) throw new Error("Invalid stored workflow");
  const oldDisabled = old.disabled;
  const oldPositions = old.positions;
  const config = defaultWorkflow(old.qa);
  config.configVersion = old.configVersion;
  const prior = new Set(Object.keys(dependencies).map(id => legacyIds[id] ?? id));
  config.disabled = TASKS.filter(t => !prior.has(t.id) || oldDisabled.some(id => (legacyIds[id] ?? id) === t.id)).map(t => t.id);
  for (const [key, position] of Object.entries(oldPositions)) {
    const id = legacyIds[key] ?? key;
    if (taskById.has(id)) config.positions[id] = position;
  }
  if (!validWorkflow(config)) throw new Error("Invalid migrated workflow");
  return config;
}
