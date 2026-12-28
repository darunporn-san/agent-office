import { assignedTasks, parseObject } from "../../orchestrator/role-context.ts";
import { approvalPolicy, QA_PLANNING_LIMIT, stageBarrier, validRequirements } from "./execution-policy.ts";
import { resolveQaData, validBuildInput, validQaArtifact } from "../../orchestrator/qa-tasks.ts";
import { ROLE_KEYS, type RoleKey, type StageRecord } from "../../orchestrator/types.ts";
import { buildInputs, qaById, qaInScope } from "./qa.ts";
import { unitEvidenceProblem } from "./unit-evidence.ts";
import { completionGates, dependencyRegistry, substitutes, validateGraph, type DependencyRegistry, type RegistryIssue } from "./dependency-registry.ts";
import type { WorkflowConfig } from "./workflow.ts";

export type Readiness = "DISABLED" | "BLOCKED" | "READY";
export type Execution = StageRecord["status"] | "queued" | "running";
export type Freshness = "FRESH" | "STALE";

export interface ArtifactEvidence {
  content: string;
  requirementVersion: number;
  producer?: string;
  approved?: boolean;
  freshness?: Freshness;
  targetBuild?: string;
}

export interface ReadinessSnapshot {
  workflow: WorkflowConfig;
  enabled: Partial<Record<RoleKey, boolean>>;
  requirement?: string;
  requirementVersion: number;
  approved?: boolean;
  execution?: Record<string, Execution>;
  // Keys are canonical artifact names, including derived inputs from qaInputs.
  artifacts?: Record<string, ArtifactEvidence>;
  activeStages?: readonly string[];
  stageExecution?: Record<string, Execution>;
  approvalDecision?: "approve" | "reject" | "pending" | "invalid";
  qaInputs?: Record<string, string>;
  buildEvidence?: "VERIFIED" | "CONFIGURED" | "MISSING" | "AMBIGUOUS";
}

export interface ReadinessResult {
  taskId: string;
  canRun: boolean;
  status: Readiness;
  execution?: Execution;
  stageExecution?: Execution;
  completionEvidence?: "VERIFIED" | "UNVERIFIED";
  freshness?: Freshness;
  blockingReasons: { code: string; message: string; upstreamId?: string }[];
  missingInputs: string[];
  missingArtifacts: string[];
  waitingForTasks: string[];
  suggestedActions: string[];
}

function present(value: unknown): boolean {
  if (typeof value === "string") return Boolean(value.trim());
  if (Array.isArray(value)) return value.some(present);
  if (value && typeof value === "object") return Object.values(value).some(present);
  return value === true || typeof value === "number";
}

function validContent(name: string, content: string): boolean {
  if (!content.trim()) return false;
  const value = parseObject(content);
  switch (name) {
    // Unit test evidence is a real test run written by the orchestrator, never an agent-reported flag.
    case "backend-unit":
    case "frontend-unit":
      return !unitEvidenceProblem(content);
    case "database-design":
    case "database-implementation":
    case "security-review":
      return !!value && (value.verified === true ||
        value[name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] === true);
    case "requirements.json":
      return validRequirements(content);
    case "implementation-plan.json":
      return Array.isArray(value?.tasks) && value.tasks.some(task => task && typeof task.owner === "string" && task.owner.trim());
    case "design-spec.json":
      return !!value && [value.screens, value.interfaces, value.userFlow, value.userFlows].some(present);
    case "api-ready":
    case "ui-ready":
    case "integrated-components":
    case "integrated-build":
    case "testable-build":
      return validBuildInput(name, content);
    case "openapi.yaml":
      return !!value?.openapi && present(value.paths) ||
        /^openapi:\s*["']?3\.\d+\.\d+/m.test(content) && /^paths:\s*\r?\n[ \t]+\/[^\n]*:/m.test(content);
    case "acceptance-criteria":
      return !!value && present(value.acceptanceCriteria) || /\bAC-\d+\b/.test(content);
    case "target-url":
      try {
        const url = new URL(content);
        return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
      } catch {
        return false;
      }
    case "execution-results":
      return !!value && Object.values(value).some(result =>
        !!result && typeof result === "object" && "status" in result && ["PASS", "FAIL"].includes(String(result.status)));
    default:
      return name.endsWith(".json") ? !!value && present(value) : true;
  }
}

export function evaluateReadiness(snapshot: ReadinessSnapshot, registry: DependencyRegistry = dependencyRegistry) {
  const { workflow, enabled, requirementVersion, execution = {} } = snapshot;
  const qa = workflow.qa;
  const issues: RegistryIssue[] = [...registry.issues];
  const edges = new Map(Object.entries(workflow.dependencies));
  issues.push(...validateGraph(edges));
  for (const id of edges.keys()) {
    if (!registry.rules.has(id)) issues.push({ code: "MISSING_PRODUCER", detail: "UNKNOWN_TASK_ID", path: [id] });
  }
  for (const [id, { task }] of registry.rules) {
    const configured = edges.get(id);
    if (!configured || configured.length !== task.dependencies.length ||
        configured.some((parent, index) => parent !== task.dependencies[index])) {
      issues.push({ code: "MISSING_DEPENDENCY", detail: "INVALID_WORKFLOW", path: [id] });
    }
  }
  const development = !!(enabled.backend || enabled.frontend);
  const artifacts = new Map<string, ArtifactEvidence>();
  for (const [name, content] of Object.entries(qa?.approved ?? {})) {
    artifacts.set(name, { content, requirementVersion: qa!.requirementVersion!, approved: true });
  }
  for (const [name, content] of Object.entries({
    "target-build": qa?.targetBuild, "test-environment": qa?.environment, "target-url": qa?.targetUrl,
  })) {
    if (content) artifacts.set(name, { content, requirementVersion, approved: true });
  }
  for (const [name, artifact] of Object.entries(snapshot.artifacts ?? {})) artifacts.set(name, artifact);
  const requirements = artifacts.get("requirements.json");
  const approved = approvalPolicy({
    baRequested: !!enabled.ba && ["analysis", "criteria"].some(id => !workflow.disabled.includes(id)),
    revision: requirementVersion,
    decision: snapshot.approvalDecision ?? (snapshot.approved === undefined ? undefined : snapshot.approved ? "approve" : "pending"),
    external: !enabled.ba && requirements?.approved ? { ...requirements, approved: requirements.freshness !== "STALE",
      revision: requirements.requirementVersion } : undefined,
    qa,
  });
  const source = Object.fromEntries([...artifacts].filter(([name, artifact]) =>
    artifact.requirementVersion === requirementVersion && artifact.freshness !== "STALE" &&
    (artifact.approved || (artifact.producer && registry.rules.get(artifact.producer)?.task.outputArtifacts.includes(name)))
  ).map(([name, artifact]) => [name, artifact.content]));
  const currentQa = qa && qa.requirementVersion !== requirementVersion ? { ...qa, approved: undefined } : qa;
  const derived = snapshot.qaInputs ?? resolveQaData(currentQa, {}, source, approved).data;
  for (const [name, content] of Object.entries(derived)) {
    if (artifacts.has(name) || !content?.trim()) continue;
    const parent = name === "acceptance-criteria" || name === "approved-requirements" ? requirements
      : name === "user-flow" || name === "interface-specs" ? artifacts.get("design-spec.json") : undefined;
    if (parent) {
      const producer = name === "acceptance-criteria" ? "criteria" : name === "user-flow" ? "flow"
        : name === "interface-specs" ? "design" : parent.producer;
      artifacts.set(name, { ...parent, producer, content });
    } else if (!name.endsWith(".json")) {
      artifacts.set(name, { content, requirementVersion, approved: true });
    }
  }
  const active = new Set<string>();
  const applicable = new Set<string>();
  const disabled = new Set(workflow.disabled);
  for (const [id, { task }] of registry.rules) {
    if (disabled.has(id) || !enabled[task.agentId]) continue;
    if (qaById.has(id) && !qaInScope(id, true, development, qa)) continue;
    applicable.add(id);
    if (execution[id] === "running" || execution[id] === "queued") active.add(task.stage);
  }
  for (const stage of snapshot.activeStages ?? []) active.add(stage);
  for (const [role, value] of Object.entries(enabled)) {
    if (!ROLE_KEYS.includes(role as RoleKey) || typeof value !== "boolean") {
      issues.push({ code: "INVALID_TEAM", path: [role] });
    }
  }
  if (!applicable.size) issues.push({ code: "INVALID_TEAM", path: [] });
  for (const id of disabled) {
    if (!registry.rules.has(id)) issues.push({ code: "MISSING_DEPENDENCY", path: [id] });
  }
  const configIssues = [...issues];
  const results = new Map<string, ReadinessResult>();
  for (const [id, rule] of registry.rules) {
    const { task } = rule;
    const result: ReadinessResult = {
      taskId: id, canRun: false, status: "DISABLED", execution: execution[id],
      blockingReasons: [], missingInputs: [], missingArtifacts: [], waitingForTasks: [], suggestedActions: [],
    };
    result.stageExecution = snapshot.stageExecution?.[task.stage];
    results.set(id, result);
    function block(code: string, message: string, action: string, upstreamId?: string) {
      result.blockingReasons.push({ code, message, upstreamId });
      if (!result.suggestedActions.includes(action)) result.suggestedActions.push(action);
    }
    function check(name: string, producer?: string, completion = false): boolean {
      const artifact = artifacts.get(name);
      if (!artifact) return false;
      const qaOutput = qaById.get(producer ?? artifact.producer ?? "");
      const payload = parseObject(artifact.content);
      if (artifact.requirementVersion !== requirementVersion || artifact.freshness === "STALE" ||
          (qaOutput && payload?.requirementVersion && payload.requirementVersion !== requirementVersion + ".0.0") ||
          (payload?.targetBuild && qa?.targetBuild && payload.targetBuild !== qa.targetBuild) ||
          (artifact.targetBuild && qa?.targetBuild && artifact.targetBuild !== qa.targetBuild)) {
        result.freshness = "STALE";
        if (!completion) block("STALE_ARTIFACT", name, "Refresh " + name, producer);
        return false;
      }
      const sharedBa = producer === "analysis" && artifact.producer === "criteria" && name === "requirements.json";
      if (producer && artifact.producer !== producer && (completion || !artifact.approved) && !sharedBa) return false;
      if (artifact.producer) {
        const source = registry.rules.get(artifact.producer);
        if (!source || (!source.evidence.includes(name) && !source.task.outputArtifacts.includes(name) &&
            !(name === "approved-requirements" && source.task.agentId === "ba"))) return false;
      }
      if (!artifact.producer && !artifact.approved) return false;
      if (!validContent(name, artifact.content)) return false;
      if (name === "implementation-plan.json" && (task.agentId === "backend" || task.agentId === "frontend") &&
          !assignedTasks(parseObject(artifact.content), task.agentId).length) return false;
      if (qaOutput && !validQaArtifact(qaOutput.id, artifact.content, requirementVersion + ".0.0", qa?.targetBuild)) return false;
      result.freshness ??= "FRESH";
      return true;
    }
    if (execution[id] === "completed") {
      const confirmed = rule.evidence.every(name => check(name, id, true)) &&
        (id !== "criteria" || check("requirements.json", "analysis", true));
      result.completionEvidence = confirmed ? "VERIFIED" : "UNVERIFIED";
      if (!confirmed) result.execution = undefined;
    }
    if (!applicable.has(id)) {
      block("DISABLED", task.taskName, "Enable the agent and task within scope");
      continue;
    }
    for (const issue of configIssues) {
      const code = issue.detail ?? issue.code;
      block(code, code + " · " + issue.path.join(" → "), code === "INVALID_TEAM" ? "Open Team Configuration" : "Review Workflow Template");
    }
    if (active.has(task.stage)) block("ACTIVE_EXECUTION", task.stage, "Wait for the active stage");
    if (rule.inputs.length && !snapshot.requirement?.trim()) {
      result.missingInputs.push("requirement.md");
      block("MISSING_INPUT", "Requirement is missing or blank", "Add Requirement");
    }
    const qaTask = qaById.get(id);
    if (qaTask && snapshot.buildEvidence === "AMBIGUOUS" && qaTask.taskCategory !== "planning") {
      block("INVALID_ARTIFACT", "Multiple build identities", "Review Target Build and Environment");
    }
    if (task.agentId !== "ba" && id !== "requirement-review" && !approved) {
      result.missingInputs.push("requirement-approval");
      const rejected = snapshot.approvalDecision === "reject";
      block(rejected ? "APPROVAL_REJECTED" : "APPROVAL_REQUIRED",
        rejected ? "Requirement approval was rejected" : "Requirement approval is missing or invalid", "View Approval");
    }
    // QA execution that needs a verified build also needs verified unit evidence for every in-scope role.
    if (qaTask && qaTask.taskCategory !== "planning" && qaTask.requiredArtifacts.some(name =>
        ["testable-build", "integrated-build", "integrated-components", "api-ready", "ui-ready"].includes(name))) {
      for (const unit of ["backend-unit", "frontend-unit"]) {
        if (!applicable.has(unit) || (execution[unit] === "completed" && check(unit, unit, true))) continue;
        block("MISSING_ARTIFACT", unit, "Provide verified unit test evidence", unit);
      }
    }
    const required = [...rule.artifacts];
    if (qa?.mode === "qa-only" && qaTask && qaTask.taskCategory !== "planning" && id !== "test-report") {
      required.push("target-build", "test-environment", "target-url");
    }
    for (const name of new Set(required)) {
      if (check(name)) continue;
      result.missingArtifacts.push(name);
      block(artifacts.has(name) ? "INVALID_ARTIFACT" : "MISSING_ARTIFACT", name, "Provide " + name);
    }
    for (const parent of task.dependencies) {
      const upstream = registry.rules.get(parent);
      if (!upstream) continue;
      const selected = applicable.has(parent);
      if (id === "test-report" && !selected) continue;
      // Reviewer may start once the unit parent's stage is complete; its evidence gates completion.
      if (completionGates[id]?.includes(parent) && execution[parent] === "completed") continue;
      const replacement = !selected && required.some(name =>
        substitutes[parent]?.includes(name) && artifacts.get(name)?.approved && check(name) &&
        (parent !== "criteria" || check("acceptance-criteria", "criteria")));
      if (replacement) continue;
      const missing = upstream.evidence.filter(name => !check(name, parent));
      if (execution[parent] === "completed") {
        for (const name of missing) {
          if (!result.missingArtifacts.includes(name)) result.missingArtifacts.push(name);
        }
      }
      const completed = execution[parent] === "completed" &&
        (parent !== "criteria" || execution.analysis === "completed" && check("requirements.json", "analysis"));
      const reusable = upstream.evidence.every(name => artifacts.get(name)?.approved);
      if (!missing.length && (completed || ((!selected || execution[parent] === "skipped") && reusable))) continue;
      result.waitingForTasks.push(parent);
      const code = selected ? "WAITING_TASK" : "MISSING_PRODUCER";
      if (!selected) issues.push({ code: "MISSING_PRODUCER", path: [id, parent] });
      block(code, "Waiting for " + upstream.task.taskName, selected ? "Complete " + parent : "Enable " + parent, parent);
    }

    result.canRun = !result.blockingReasons.length;
    result.status = result.canRun ? "READY" : "BLOCKED";
  }
  // A shared invocation starts at its entry tasks. Internal results are checked
  // after the invocation, never used as a prerequisite for starting itself.
  const stages = new Map<string, { taskIds: string[]; canRun: boolean; dispatchBlockers: string[] }>();
  for (const [id, rule] of registry.rules) {
    if (!applicable.has(id)) continue;
    const stage = stages.get(rule.task.stage) ?? { taskIds: [], canRun: true, dispatchBlockers: [] };
    stage.taskIds.push(id);
    const result = results.get(id)!;
    const internalOutputs = rule.internalDependencies.flatMap(parent =>
      registry.rules.get(parent)?.task.outputArtifacts ?? []);
    const internalOnly = rule.internalDependencies.length > 0 && result.blockingReasons.every(reason =>
      (reason.code === "WAITING_TASK" && rule.internalDependencies.includes(reason.upstreamId!)) ||
      (["MISSING_ARTIFACT", "STALE_ARTIFACT", "INVALID_ARTIFACT"].includes(reason.code) &&
        internalOutputs.includes(reason.message)));
    if (!result.canRun && !internalOnly) {
      stage.canRun = false;
    }
    stages.set(rule.task.stage, stage);
  }
  for (const [id, unit] of stages) {
    const parents = registry.units.get(id) ?? [];
    for (const parent of parents) {
      const upstream = stages.get(parent);
      const state = snapshot.stageExecution?.[parent] ?? (upstream?.taskIds.every(key => execution[key] === "completed")
        ? "completed" : undefined);
      const reusable = state === "skipped" && upstream?.taskIds.every(key =>
        registry.rules.get(key)!.evidence.every(name => artifacts.get(name)?.approved &&
          artifacts.get(name)?.requirementVersion === requirementVersion && artifacts.get(name)?.freshness !== "STALE" &&
          validContent(name, artifacts.get(name)!.content)));
      if (active.has(parent) || state === "running" || state === "queued" ||
          stageBarrier(!!upstream, state, (!upstream && unit.canRun) || !!reusable)) {
        unit.dispatchBlockers.push(parent);
      }
    }
    const qaTask = qaById.get(id);
    if (qaTask && qaTask.requiredArtifacts.some(name => buildInputs.includes(name))) {
      for (const parent of ["backend", "frontend", "review"]) {
        if (active.has(parent) && !unit.dispatchBlockers.includes(parent)) unit.dispatchBlockers.push(parent);
      }
    }
    if (qaTask && (id === "automation-test-prep" || qaTask.taskCategory === "completion")) {
      for (const parent of active) {
        if (qaById.has(parent) && parent !== id && !unit.dispatchBlockers.includes(parent)) unit.dispatchBlockers.push(parent);
      }
    }
    if (qaTask && qaTask.taskCategory !== "planning" &&
        [...active].some(key => qaById.get(key)?.taskCategory !== undefined && qaById.get(key)?.taskCategory !== "planning")) {
      unit.dispatchBlockers.push("executionLock");
    }
    if (qaTask && qaTask.taskCategory === "planning" &&
        [...active].filter(key => qaById.get(key)?.taskCategory === "planning").length >= QA_PLANNING_LIMIT) {
      unit.dispatchBlockers.push("planningLimit");
    }
    if (active.has(id)) unit.dispatchBlockers.push("activeExecution");
    if (unit.dispatchBlockers.length) unit.canRun = false;
  }
  return { results, issues, stages };
}
