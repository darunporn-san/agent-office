import { ROLE_KEYS } from "../../orchestrator/types.ts";
import { workflowStagesFor } from "../../orchestrator/workflow-engine.ts";
import { QA_TASKS, qaById } from "./qa.ts";
import { TASKS, type Task } from "./workflow.ts";

export interface DependencyRule {
  task: Task;
  inputs: readonly string[];
  artifacts: readonly string[];
  evidence: readonly string[];
  stageDependencies: readonly string[];
  internalDependencies: readonly string[];
  externalDependencies: readonly string[];
}

export type RegistryIssue = {
  code: "CIRCULAR_DEPENDENCY" | "MISSING_DEPENDENCY" | "MISSING_PRODUCER" | "INVALID_TEAM";
  detail?: "DUPLICATE_TASK_ID" | "UNKNOWN_TASK_ID" | "INVALID_STAGE_CONFIGURATION" | "INVALID_WORKFLOW";
  path: string[];
};

const required: Record<string, string[]> = {
  analysis: [],
  criteria: ["requirements.json"],
  system: ["requirements.json"],
  contract: ["architecture.json", "implementation-plan.json"],
  database: ["architecture.json", "implementation-plan.json"],
  flow: ["requirements.json"],
  design: ["design-spec.json"],
  api: ["openapi.yaml", "implementation-plan.json"],
  db: ["architecture.json", "implementation-plan.json"],
  "backend-unit": [],
  ui: ["design-spec.json", "implementation-plan.json"],
  integration: ["openapi.yaml"],
  "frontend-unit": [],
  review: [],
  security: [],
  environment: ["architecture.json"],
  ci: ["environment.json"],
};

const evidence: Record<string, string[]> = {
  analysis: ["requirements.json"],
  criteria: ["acceptance-criteria"],
  database: ["database-design"],
  flow: ["user-flow"],
  design: ["interface-specs"],
  api: ["api-ready"],
  db: ["database-implementation"],
  "backend-unit": ["backend-unit"],
  ui: ["ui-ready"],
  integration: ["integrated-components"],
  "frontend-unit": ["frontend-unit"],
  security: ["security-review"],
};

// Phase 2.4: Reviewer may START once the source is built, in parallel with the unit test run. The unit
// tasks stay required dependencies, but as a COMPLETION gate: Review completion (engine) and readiness
// both need VERIFIED unit-test evidence for every in-scope parent listed here.
export const completionGates: Readonly<Record<string, readonly string[]>> = {
  review: ["backend-unit", "frontend-unit"],
  security: ["backend-unit", "frontend-unit"],
};

// Only these inputs can replace a disabled producer. A filename alone is insufficient.
export const substitutes: Readonly<Record<string, readonly string[]>> = {
  criteria: ["requirements.json", "approved-requirements", "acceptance-criteria"],
  contract: ["openapi.yaml", "integration-contract"],
  flow: ["user-flow", "design-spec.json"],
  design: ["interface-specs", "design-spec.json"],
  api: ["api-ready"],
  ui: ["ui-ready"],
};

export function validateGraph(edges: ReadonlyMap<string, readonly string[]>): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const visited = new Set<string>();
  const stack: string[] = [];
  function visit(id: string) {
    const index = stack.indexOf(id);
    if (index >= 0) {
      issues.push({ code: "CIRCULAR_DEPENDENCY", path: [...stack.slice(index), id] });
      return;
    }
    if (visited.has(id)) return;
    const parents = edges.get(id);
    if (!parents) {
      issues.push({ code: "MISSING_DEPENDENCY", path: [...stack, id] });
      return;
    }
    stack.push(id);
    for (const parent of parents) visit(parent);
    stack.pop();
    visited.add(id);
  }
  for (const id of edges.keys()) visit(id);
  return issues;
}

export function createDependencyRegistry(tasks: readonly Task[] = TASKS) {
  const stages = workflowStagesFor(ROLE_KEYS, true);
  const byId = new Map(tasks.map(task => [task.id, task]));
  const edges = new Map(tasks.map(task => [task.id, task.dependencies]));
  const issues = validateGraph(edges);
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) issues.push({ code: "INVALID_TEAM", detail: "DUPLICATE_TASK_ID", path: [task.id] });
    seen.add(task.id);
  }
  const rules = new Map<string, DependencyRule>();
  const units = new Map<string, Set<string>>();
  for (const task of tasks) {
    const qa = qaById.get(task.id);
    const stage = stages.find(item => item.id === task.stage);
    if (!qa && (!stage || stage.role !== task.agentId || !required[task.id])) {
      issues.push({ code: "MISSING_PRODUCER", detail: !required[task.id] ? "UNKNOWN_TASK_ID" : "INVALID_STAGE_CONFIGURATION",
        path: [task.id, task.stage] });
    }
    const internalDependencies = task.dependencies.filter(id => byId.get(id)?.stage === task.stage);
    const externalDependencies = task.dependencies.filter(id => !internalDependencies.includes(id));
    // QA dispatch uses individual tasks, even for IDs shared with legacy stages.
    const stageDependencies = qa ? [] : stage?.dependsOn ?? [];
    const unit = units.get(task.stage) ?? new Set<string>();
    for (const id of externalDependencies) unit.add(byId.get(id)?.stage ?? id);
    for (const id of stageDependencies) unit.add(id);
    units.set(task.stage, unit);
    rules.set(task.id, {
      task,
      inputs: task.id === "analysis" ? ["requirement.md"] : [],
      artifacts: qa?.requiredArtifacts ?? required[task.id] ?? [],
      evidence: evidence[task.id] ?? task.outputArtifacts,
      stageDependencies, internalDependencies, externalDependencies,
    });
  }
  for (const qa of QA_TASKS) {
    if (!byId.has(qa.id)) issues.push({ code: "MISSING_PRODUCER", path: [qa.id] });
  }
  if (!issues.length) {
    issues.push(...validateGraph(new Map(Array.from(units, ([id, deps]) => [id, [...deps]]))));
  }
  return { rules, issues, units };
}

export type DependencyRegistry = ReturnType<typeof createDependencyRegistry>;
export const dependencyRegistry = createDependencyRegistry();
