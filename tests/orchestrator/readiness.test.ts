import assert from "node:assert/strict";
import { qaInputs } from "../../orchestrator/qa-tasks.ts";
import test from "node:test";
import { ROLE_KEYS } from "../../orchestrator/types.ts";
import { createDependencyRegistry, dependencyRegistry, validateGraph } from "../../src/data/dependency-registry.ts";
import { evaluateReadiness, type ReadinessSnapshot } from "../../src/data/readiness.ts";
import { QA_TASKS } from "../../src/data/qa.ts";
import { TASKS, defaultWorkflow } from "../../src/data/workflow.ts";

function snapshot(): ReadinessSnapshot {
  return {
    workflow: defaultWorkflow(),
    enabled: Object.fromEntries(ROLE_KEYS.map(role => [role, true])),
    requirement: "FR-01",
    requirementVersion: 2,
    approved: true,
    execution: { analysis: "completed", criteria: "completed" },
    artifacts: {
      "requirements.json": {
        producer: "analysis", requirementVersion: 2,
        content: JSON.stringify({
          userStories: [{ id: "US-01", description: "Sign in" }],
          acceptanceCriteria: [{ id: "AC-01", description: "Valid login" }],
        }),
      },
    },
  };
}

// Phase 2.4: unit test evidence is a real test-run record written by the orchestrator.
const sha = "a".repeat(64);
const unitEvidence = (scope: "backend" | "frontend") => JSON.stringify({
  projectId: "p", runId: "r", requirementVersion: "2.0.0", taskId: scope + "-unit", scope, command: ["node", "--test"], cwd: ".",
  framework: "node-test", exitCode: 0, testCount: 3, passed: 3, failed: 0, skipped: 0, artifactRef: ".agent-office/artifacts/unit-tests/r/log.txt",
  artifactHash: sha, sourceHash: sha, targetBuild: null, status: "VERIFIED", finishedAt: "2026-01-01T00:00:00.000Z",
});

function result(state: ReadinessSnapshot, id: string) {
  return evaluateReadiness(state).results.get(id)!;
}

test("registry covers every task, QA input and stage without self-dependencies", () => {
  const { rules, issues, units } = dependencyRegistry;
  assert.deepEqual(issues, []);
  assert.equal(rules.size, 37);
  assert.equal(QA_TASKS.length, 20);
  assert.equal(TASKS.length - QA_TASKS.length, 17);
  for (const task of TASKS) {
    const rule = rules.get(task.id)!;
    assert.equal(rule.task.agentId, task.agentId);
    assert.deepEqual([...rule.internalDependencies, ...rule.externalDependencies].sort(), [...task.dependencies].sort());
    assert.ok(rule.evidence.length);
    assert.equal(units.get(task.stage)?.has(task.stage), false);
    if (task.requiredArtifacts) assert.deepEqual(rule.artifacts, task.requiredArtifacts);
  }
  assert.deepEqual(rules.get("criteria")!.internalDependencies, ["analysis"]);
  assert.equal(units.get("ba")!.size, 0);
  assert.deepEqual([...units.get("frontend")!].sort(), ["sa", "ux-ui"]);
});

test("missing, blank and valid BA requirements, disabled agents and active stage", () => {
  const state = snapshot();
  state.execution = {};
  state.artifacts = {};
  for (const text of [undefined, " \t\n "]) {
    state.requirement = text;
    assert.equal(result(state, "analysis").status, "BLOCKED");
    assert.deepEqual(result(state, "analysis").missingInputs, ["requirement.md"]);
  }
  state.requirement = "FR-01";
  assert.equal(result(state, "analysis").canRun, true);
  assert.equal(result(state, "criteria").status, "BLOCKED");
  assert.deepEqual(evaluateReadiness(state).stages.get("ba"), { taskIds: ["analysis", "criteria"], canRun: true, dispatchBlockers: [] });
  state.execution.analysis = "running";
  assert.equal(result(state, "analysis").execution, "running");
  assert.equal(result(state, "analysis").canRun, false);
  state.enabled.ba = false;
  assert.equal(result(state, "analysis").status, "DISABLED");
  assert.equal(result(state, "system").status, "BLOCKED");
  assert.ok(evaluateReadiness(state).issues.some(issue => issue.code === "MISSING_PRODUCER"));
});

test("SA needs successful analysis, criteria evidence and approval", () => {
  const state = snapshot();
  assert.equal(result(state, "system").status, "READY");
  assert.equal(result(state, "analysis").execution, "completed");
  state.execution!.analysis = "failed";
  assert.equal(result(state, "system").canRun, false);
  state.execution!.analysis = "completed";
  state.approved = false;
  assert.ok(result(state, "system").missingInputs.includes("requirement-approval"));
  state.approved = true;
  const artifact = state.artifacts!["requirements.json"];
  for (const content of ["{}", "bad json", '{"markdown":"# FR-01"}', '{"userStories":[{"id":"US-01"}],"acceptanceCriteria":[]}']) {
    artifact.content = content;
    assert.equal(result(state, "system").canRun, false, content);
  }
  artifact.content = JSON.stringify({ "requirements.md": "## FR-01\nLogin\n## AC-01\nValid login" });
  assert.equal(result(state, "system").canRun, true);
  artifact.requirementVersion = 1;
  assert.equal(result(state, "system").freshness, "STALE");
  assert.equal(result(state, "system").canRun, false);
  artifact.requirementVersion = 2;
  artifact.freshness = "STALE";
  assert.equal(result(state, "system").status, "BLOCKED");
});

test("disabled producer requires an explicit validated replacement", () => {
  const state = snapshot();
  state.enabled.ba = false;
  assert.equal(result(state, "system").canRun, true);
  state.execution = {};
  assert.equal(result(state, "system").canRun, false);
  state.artifacts!["requirements.json"].approved = true;
  assert.equal(result(state, "system").canRun, true);
  state.artifacts!["requirements.json"].requirementVersion = 1;
  assert.equal(result(state, "system").canRun, false);
});

test("cycles, missing dependency and missing stage producer fail closed", () => {
  const edges = new Map([["a", ["b"]], ["b", ["a", "missing"]]]);
  assert.deepEqual(validateGraph(edges), [
    { code: "CIRCULAR_DEPENDENCY", path: ["a", "b", "a"] },
    { code: "MISSING_DEPENDENCY", path: ["a", "b", "missing"] },
  ]);
  const state = snapshot();
  state.workflow.dependencies.analysis = ["criteria"];
  assert.equal(result(state, "analysis").canRun, false);
  assert.ok(evaluateReadiness(state).issues.some(issue => issue.code === "CIRCULAR_DEPENDENCY"));
  const registry = createDependencyRegistry(TASKS.map(task => task.id === "analysis" ? { ...task, stage: "unknown" } : task));
  assert.ok(registry.issues.some(issue => issue.code === "MISSING_PRODUCER"));
});

test("all 37 tasks enforce every required input and selected upstream edge", () => {
  const state = snapshot();
  state.workflow.disabled = [];
  state.requirement = undefined;
  state.execution = {};
  state.artifacts = {};
  const { results } = evaluateReadiness(state);
  for (const [id, rule] of dependencyRegistry.rules) {
    const item = results.get(id)!;
    assert.equal(item.status, "BLOCKED", id);
    assert.deepEqual(item.missingArtifacts, rule.artifacts, id);
    assert.deepEqual(item.waitingForTasks, rule.task.dependencies, id);
    for (const name of rule.inputs) assert.ok(item.missingInputs.includes(name), id);
  }
});

test("existing QA scope, approval version, target and input validation", () => {
  const state = snapshot();
  state.workflow = defaultWorkflow({ mode: "frontend-only", projectType: "existing" });
  assert.equal(result(state, "api-test").status, "DISABLED");
  assert.equal(result(state, "test-plan").canRun, true);
  assert.equal(result(state, "functional-test-cases").canRun, true);
  state.workflow = defaultWorkflow({ mode: "api-only", projectType: "existing" });
  assert.equal(result(state, "ui-test").status, "DISABLED");
  state.workflow = defaultWorkflow({
    mode: "qa-only", projectType: "existing", requirementVersion: 1,
    approved: { "tracking-spec": "events" },
  });
  state.workflow.disabled = state.workflow.disabled.filter(id => id !== "analytics-test");
  const missing = result(state, "analytics-test");
  assert.equal(missing.freshness, "STALE");
  assert.deepEqual(missing.missingArtifacts, ["tracking-spec", "target-build", "test-environment", "target-url"]);
  Object.assign(state.workflow.qa!, {
    requirementVersion: 2, targetBuild: "v2", environment: "test", targetUrl: "https://example.test",
  });
  assert.equal(result(state, "analytics-test").canRun, true);
  state.workflow.qa!.targetUrl = "file:///tmp";
  assert.equal(result(state, "analytics-test").canRun, false);
});

test("QA execution checks case identity, schema version and readiness flag", () => {
  const state = snapshot();
  state.execution!["api-test-cases"] = "completed";
  state.execution!.api = "completed";
  const cases = {
    projectId: "p", runId: "r", attempt: 1, sourceArtifactVersions: {}, targetBuild: null,
    environment: null, testScope: "API", evidenceReferences: [],
    taskId: "api-test-cases", category: "planning", status: "completed", artifactVersion: 1,
    requirementVersion: "2.0.0", data: { cases: ["login"] },
  };
  state.artifacts!["api-test-cases.json"] = {
    producer: "api-test-cases", requirementVersion: 2, content: JSON.stringify(cases),
  };
  state.artifacts!["api-ready"] = { producer: "api", requirementVersion: 2, content: '{"apiReady":true}' };
  // Phase 2.4: QA that needs a verified build also needs verified unit test evidence for every in-scope role.
  assert.equal(result(state, "api-test").canRun, false);
  state.execution!["backend-unit"] = "completed";
  state.execution!["frontend-unit"] = "completed";
  state.artifacts!["backend-unit"] = { producer: "backend-unit", requirementVersion: 2, content: unitEvidence("backend") };
  state.artifacts!["frontend-unit"] = { producer: "frontend-unit", requirementVersion: 2, content: unitEvidence("frontend") };
  assert.equal(result(state, "api-test").canRun, true);
  const flagOnly = { producer: "backend-unit", requirementVersion: 2, content: '{"backendUnit":true,"verified":true}' };
  state.artifacts!["backend-unit"] = flagOnly;
  assert.equal(result(state, "api-test").canRun, false, "an agent flag is not unit test evidence");
  assert.equal(result(state, "backend-unit").completionEvidence, "UNVERIFIED");
  state.artifacts!["backend-unit"] = { producer: "backend-unit", requirementVersion: 2, content: unitEvidence("backend") };
  state.artifacts!["api-ready"].content = '{"apiReady":false}';
  assert.equal(result(state, "api-test").canRun, false);
  state.artifacts!["api-ready"].content = '{"apiReady":true}';
  state.artifacts!["api-ready"].producer = "ui";
  assert.equal(result(state, "api-test").canRun, false);
  state.artifacts!["api-ready"].producer = "api";
  state.artifacts!["api-test-cases.json"].content = JSON.stringify({ ...cases, requirementVersion: "1.0.0" });
  assert.equal(result(state, "api-test").freshness, "STALE");
  assert.equal(result(state, "api-test").canRun, false);
  state.artifacts!["api-test-cases.json"].content = JSON.stringify({ ...cases, artifactVersion: 2 });
  assert.equal(result(state, "api-test").canRun, false);
});

test("evaluation is deterministic and does not mutate the snapshot", () => {
  const state = snapshot();
  const original = structuredClone(state);
  assert.deepEqual(evaluateReadiness(state), evaluateReadiness(state));
  assert.deepEqual(state, original);
});

test("disabled BA needs valid external approval, while pending and rejection take precedence", () => {
  const state = snapshot();
  state.enabled.ba = false;
  state.execution = {};
  state.approved = undefined;
  const artifact = state.artifacts!["requirements.json"];
  assert.equal(result(state, "system").canRun, false);
  artifact.approved = true;
  assert.equal(result(state, "system").canRun, true);
  for (const decision of ["pending", "invalid", "reject"] as const) {
    state.approvalDecision = decision;
    assert.equal(result(state, "system").canRun, false);
  }
  state.approvalDecision = undefined;
  artifact.requirementVersion = 1;
  assert.equal(result(state, "system").canRun, false);
  artifact.requirementVersion = 2;
  state.enabled.ba = true;
  assert.equal(result(state, "system").canRun, false);
});

test("task inputs can be ready while a parent stage or QA execution lock blocks dispatch", () => {
  const state = snapshot();
  state.stageExecution = { ba: "running" };
  assert.equal(result(state, "system").canRun, true);
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, false);
  state.stageExecution.ba = "failed";
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, false);
  state.stageExecution.ba = "completed";
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, true);
  state.workflow.qa = { mode: "full-stack", projectType: "existing", targetBuild: "v2",
    approved: { "regression-scope": "login" }, requirementVersion: 2 };
  state.activeStages = ["api-test"];
  const locked = evaluateReadiness(state);
  assert.equal(locked.results.get("regression")!.canRun, true);
  assert.ok(locked.stages.get("regression")!.dispatchBlockers.includes("executionLock"));
  state.activeStages = ["test-plan", "requirement-review", "api-test-cases"];
  assert.ok(evaluateReadiness(state).stages.get("functional-test-cases")!.dispatchBlockers.includes("planningLimit"));
});

test("all tasks can become ready with valid evidence, and each selected parent is required", () => {
  const state = snapshot();
  state.workflow.disabled = [];
  const artifacts = state.artifacts!;
  const execution = state.execution!;
  const inputs: Record<string, string> = {
    "architecture.json": '{"database":"postgres"}',
    "implementation-plan.json": '{"tasks":[{"owner":"backend"},{"owner":"frontend"}]}',
    "openapi.yaml": "openapi: 3.0.0\npaths:\n  /users: {}",
    "design-spec.json": '{"userFlows":["login"],"screens":["home"]}',
    "api-ready": '{"apiReady":true}',
    "ui-ready": '{"uiReady":true}',
    "testable-build": '{"testableBuild":true}',
    "integrated-components": '{"integratedComponents":true}',
    "integrated-build": '{"integratedBuild":true}',
    "execution-results": '{"api-test":{"status":"PASS"}}',
    "backend-unit": unitEvidence("backend"),
    "frontend-unit": unitEvidence("frontend"),
  };
  for (const [id, rule] of dependencyRegistry.rules) {
    execution[id] = "completed";
    for (const name of rule.artifacts) {
      if (!artifacts[name]) artifacts[name] = { approved: true, requirementVersion: 2, content: inputs[name] ?? "input" };
    }
    for (const name of rule.evidence) {
      if (artifacts[name]) continue;
      artifacts[name] = { producer: id, requirementVersion: 2, content: inputs[name] ?? '{"verified":true}' };
    }
  }
  for (const task of QA_TASKS) {
    const planning = task.taskCategory === "planning";
    artifacts[task.outputArtifacts[0]] = {
      producer: task.id, requirementVersion: 2,
      content: JSON.stringify({
        projectId: "p", runId: "r", taskId: task.id, category: task.taskCategory,
        attempt: 1, artifactVersion: 1, requirementVersion: "2.0.0", sourceArtifactVersions: {},
        targetBuild: "build", environment: "test", testScope: task.taskName,
        status: planning ? "completed" : "PASS", evidenceReferences: planning ? [] : ["log"], data: { cases: ["test"] },
      }),
    };
  }
  artifacts["acceptance-criteria"].content = "AC-01";
  const ready = evaluateReadiness(state);
  const inputsForQa = Object.fromEntries(Object.entries(artifacts).map(([name, item]) => [name, item.content]));
  for (const task of QA_TASKS) {
    const resolution = qaInputs(task, state.workflow.qa, {}, inputsForQa, true, {});
    assert.deepEqual(resolution.missing, ready.results.get(task.id)!.missingArtifacts, task.id);
    assert.equal(resolution.missing.length, 0, task.id);
  }
  for (const task of TASKS) {
    assert.equal(ready.results.get(task.id)!.canRun, true, task.id);
    for (const parent of task.dependencies) {
      execution[parent] = "failed";
      assert.equal(result(state, task.id).canRun, false, task.id + " requires " + parent);
      execution[parent] = "completed";
    }
  }
  // Phase 2.4: the unit tasks gate Review COMPLETION and verified-build QA, not the Reviewer's start.
  artifacts["backend-unit"] = { producer: "backend-unit", requirementVersion: 2, content: '{"backendUnit":true}' };
  assert.equal(result(state, "backend-unit").completionEvidence, "UNVERIFIED");
  assert.equal(result(state, "review").canRun, true, "Reviewer may start once the stage is complete");
  assert.equal(result(state, "security").canRun, true);
  assert.equal(result(state, "functional-test").canRun, false, "QA needing a verified build waits for evidence");
  assert.ok(result(state, "functional-test").blockingReasons.some(reason => reason.message === "backend-unit"));
  artifacts["backend-unit"].content = unitEvidence("backend");
  assert.equal(result(state, "functional-test").canRun, true);
});

test("diagnostics distinguish duplicate ID, unknown task and invalid stage; collapsed cycles are rejected", () => {
  const duplicate = createDependencyRegistry([...TASKS, TASKS[0]]);
  assert.equal(duplicate.issues[0].detail, "DUPLICATE_TASK_ID");
  const unknown = createDependencyRegistry([...TASKS, { ...TASKS[0], id: "unknown" }]);
  assert.ok(unknown.issues.some(issue => issue.detail === "UNKNOWN_TASK_ID"));
  const invalid = createDependencyRegistry(TASKS.map(t => t.id === "analysis" ? { ...t, stage: "unknown" } : t));
  assert.ok(invalid.issues.some(issue => issue.detail === "INVALID_STAGE_CONFIGURATION"));
  const cycle = createDependencyRegistry(TASKS.map(task => task.id === "system" ? { ...task, dependencies: ["flow"] }
    : task.id === "design" ? { ...task, dependencies: ["system"] } : task));
  assert.deepEqual(cycle.issues, [{ code: "CIRCULAR_DEPENDENCY", path: ["sa", "ux-ui", "sa"] }]);
});

test("skipped parent only permits dispatch with current reusable evidence", () => {
  const state = snapshot();
  state.execution = { analysis: "skipped", criteria: "skipped" };
  state.stageExecution = { ba: "skipped" };
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, false);
  state.artifacts!["requirements.json"].approved = true;
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, true);
  state.artifacts!["requirements.json"].freshness = "STALE";
  assert.equal(evaluateReadiness(state).stages.get("sa")!.canRun, false);
});
