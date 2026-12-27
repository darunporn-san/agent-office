import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { QA_TASKS, qaById, defaultQaTasks, qaInScope } from "../../src/data/qa.ts";
import { defaultWorkflow, migrateWorkflow, validWorkflow, taskWarnings, TASKS } from "../../src/data/workflow.ts";
import { ROLE_KEYS } from "../../orchestrator/types.ts";
import { aggregateQa, qaInputs, qaPath, resolveQaData, storeQaArtifact } from "../../orchestrator/qa-tasks.ts";
import type { AgentRunRequest, AgentRunResult, Handoff } from "../../orchestrator/types.ts";

test("registry has 20 unique tasks, mode defaults and legacy switches", () => {
  assert.equal(qaById.size, 20);
  assert.ok(qaById.get("test-report")!.dependencies.includes("ui-test"));
  assert.ok(defaultQaTasks("frontend-only").includes("accessibility-test"));
  assert.ok(!defaultQaTasks("api-only").includes("ui-test"));
  const current = defaultWorkflow();
  assert.ok(validWorkflow(current));
  const legacy = { ...current, disabled: ["functional"], dependencies: { functional: [], "api-cases": [] },
    positions: { functional: { x: 23, y: 12 } } };
  const migrated = migrateWorkflow(legacy);
  assert.ok(migrated.disabled.includes("functional-test-cases"));
  assert.ok(migrated.disabled.includes("accessibility-test"));
  assert.equal(migrated.positions["functional-test-cases"].x, 23);
  const previous = defaultWorkflow({ mode: "full-stack", projectType: "existing" });
  previous.dependencies["test-report"] = ["regression", "retest", "e2e-test", "functional-test"];
  previous.disabled = [...previous.disabled, "ui-test"];
  previous.positions["ui-test"] = { x: 25, y: 35 };
  const migratedPrevious = migrateWorkflow(previous);
  assert.deepEqual(migratedPrevious.qa, previous.qa);
  assert.ok(migratedPrevious.dependencies["test-report"].includes("ui-test"));
  assert.ok(migratedPrevious.disabled.includes("ui-test"));
  assert.deepEqual(migratedPrevious.positions["ui-test"], previous.positions["ui-test"]);
  assert.equal(taskWarnings(current, new Set(["ba"])).size, 0);
});

test("all team roles have unique canvas positions and Tester can run without Reviewer", () => {
  const workflow = defaultWorkflow();
  assert.deepEqual(new Set(TASKS.map(task => task.agentId)), new Set(ROLE_KEYS));
  assert.equal(new Set(Object.values(workflow.positions).map(point => point.x + ":" + point.y)).size, TASKS.length);
  assert.ok(QA_TASKS.every(task => !task.dependencies.includes("review") && !task.dependencies.includes("security")));
  const enabled = new Set(ROLE_KEYS.filter(role => role !== "reviewer"));
  assert.equal(taskWarnings(workflow, enabled).size, 0);
  const inputs = {
    "backend-result.json": JSON.stringify({ testableBuild: true, integratedComponents: true, integratedBuild: true, targetBuild: "build-1" }),
    "functional-test-cases.json": "cases", "integration-test-cases.json": "cases", "e2e-test-cases.json": "cases",
    "tracking-spec": "tracking", "regression-scope": "scope",
  };
  for (const id of ["functional-test", "integration-test", "e2e-test", "analytics-test", "regression"]) {
    assert.deepEqual(qaInputs(qaById.get(id)!, undefined, {}, inputs, true, {}).missing, []);
  }
  const withoutBuild = { ...inputs, "backend-result.json": JSON.stringify({ testableBuild: false }) };
  assert.ok(qaInputs(qaById.get("functional-test")!, undefined, {}, withoutBuild, true, {}).missing.includes("testable-build"));
});

test("retest can use an approved external bug fix", () => {
  const qaOnly = { mode: "qa-only" as const, projectType: "existing" as const };
  assert.equal(qaInScope("retest", true, false, qaOnly), false);
  assert.equal(qaInScope("retest", true, true, qaOnly), true);
  assert.equal(qaInScope("retest", true, false, { ...qaOnly, approved: { "bug-fix": "fix-1" } }), true);
});

test("approved inputs are scoped to the task and missing dependencies block it", () => {
  const task = qaById.get("api-test-cases")!;
  const source = { "openapi.yaml": "api", "acceptance-criteria": "AC-01", "design-spec.json": "ui" };
  const available = qaInputs(task, undefined, {}, source, true, {});
  assert.deepEqual(available.missing, []);
  assert.deepEqual(available.inputs, { "openapi.yaml": "api", "acceptance-criteria": "AC-01" });
  assert.deepEqual(qaInputs(task, undefined, {}, {}, true, {}).missing, task.requiredArtifacts);
  assert.ok(qaInputs(task, undefined, {}, source, false, {}).missing.includes("requirement-approval"));
});

test("report does not promote missing, skipped or unmapped cases to PASS", () => {
  const results = { "api-test": { status: "PASS", data: { acceptanceCriteriaIds: ["AC-01"] } } };
  const inputs = { "execution-results": JSON.stringify(results), "acceptance-criteria": "AC-01" };
  assert.equal(aggregateQa(inputs, {}, ["api-test"]).verdict, "PASS");
  assert.equal(aggregateQa(inputs, {}, ["api-test", "ui-test"]).verdict, "BLOCKED");
  const withUi = aggregateQa({
    ...inputs,
    "execution-results": JSON.stringify({ ...results, "ui-test": {
      status: "PASS", data: { acceptanceCriteriaIds: ["AC-01"] },
    } }),
  }, {}, ["api-test", "ui-test"]);
  assert.equal(withUi.verdict, "PASS");
  assert.deepEqual(withUi.coverage.map(item => item.taskId), ["api-test", "ui-test"]);
  assert.equal(aggregateQa({ ...inputs, "acceptance-criteria": "AC-02" }, {}, ["api-test"]).verdict, "BLOCKED");
  assert.equal(aggregateQa(inputs, { "ui-test": { taskId: "ui-test", status: "skipped", summary: "" } },
    ["api-test", "ui-test"]).verdict, "BLOCKED");
});

test("test report inputs omit redundant execution metadata but preserve result evidence", () => {
  const payload = {
    projectId: "demo",
    runId: "qa-run",
    requirementVersion: "1.0.0",
    category: "execution",
    sourceArtifactVersions: { "api-test-cases.json": "a".repeat(64) },
    targetBuild: "build-1",
    environment: "staging",
    testScope: "API Testing",
    status: "PASS",
    evidenceReferences: ["cmd-1"],
    data: { acceptanceCriteriaIds: ["AC-01"], cases: [{ id: "TC-01", status: "PASS" }] },
  };
  const apiTest: Handoff = {
    projectId: "demo",
    requirementId: "req-1",
    requirementVersion: "1.0.0",
    runId: "qa-run",
    taskId: "api-test",
    agent: "tester",
    status: "completed",
    summary: "API test completed",
    artifacts: [{
      name: "api-test-report.json",
      path: ".agent-office/artifacts/qa/qa-run/api-test/0/api-test-report.json",
      mediaType: "application/json",
      content: JSON.stringify(payload),
    }],
    changedFiles: [],
    acceptanceCriteria: [],
    blockers: [],
    openQuestions: [],
    nextActions: [],
  };
  const result = qaInputs(qaById.get("test-report")!, undefined, { "api-test": apiTest }, {}, true, {});
  assert.deepEqual(JSON.parse(result.inputs["execution-results"]), {
    "api-test": {
      category: "execution",
      targetBuild: "build-1",
      environment: "staging",
      testScope: "API Testing",
      status: "PASS",
      evidenceReferences: ["cmd-1"],
      data: { acceptanceCriteriaIds: ["AC-01"], cases: [{ id: "TC-01", status: "PASS" }] },
    },
  });
});

function handoff(req: AgentRunRequest, data: Record<string, unknown>): Handoff {
  const task = qaById.get(req.taskId)!;
  return {
    projectId: "demo", runId: req.runId, taskId: req.taskId, requirementId: "qa", requirementVersion: "1.0.0",
    agent: "tester", status: "completed", summary: "QA", changedFiles: [], blockers: [], openQuestions: [],
    acceptanceCriteria: [], nextActions: [], artifacts: [{
      name: task.outputArtifacts[0], path: qaPath(req.runId, task, req.attempt),
      content: JSON.stringify(data), mediaType: "application/json",
    }],
  };
}

test("shared resolver validates producer, project, revision, build and QA artifact version", () => {
  const identity = { projectId: "demo", runId: "qa-run", requirementVersion: "2.0.0" };
  const settings = { mode: "full-stack" as const, projectType: "existing" as const, targetBuild: "b2" };
  const review: Handoff = {
    ...identity, taskId: "review-reviewer", agent: "reviewer", requirementId: "req",
    status: "completed", summary: "", changedFiles: [], blockers: [], openQuestions: [],
    acceptanceCriteria: [], nextActions: [], artifacts: [{
      name: "review-report.json", path: "review-report.json", mediaType: "application/json",
      content: JSON.stringify({ testableBuild: true, integratedBuild: true, targetBuild: "b2" }),
    }],
  };
  const resolve = (source: Handoff) => resolveQaData(settings, { source }, {}, true, identity).data;
  assert.ok(resolve(review)["testable-build"]);
  assert.ok(resolve(review)["integrated-build"]);
  const other: Handoff = { ...review, agent: "backend", taskId: "backend-backend",
    artifacts: [{ ...review.artifacts[0], path: "backend-result.json",
      content: JSON.stringify({ targetBuild: "b1", testableBuild: true, apiReady: true }) }] };
  const mixed = resolveQaData(undefined, { review, other }, {}, true, identity);
  assert.equal(mixed.buildEvidence, "AMBIGUOUS");
  assert.equal(mixed.data["target-build"], undefined);
  assert.equal(mixed.data["testable-build"], undefined);
  const targeted = resolveQaData(settings, { review, other }, {}, true, identity);
  assert.equal(targeted.buildEvidence, "VERIFIED");
  assert.equal(targeted.data["api-ready"], undefined);
  const configured = resolveQaData({ ...settings, environment: "test", targetUrl: "https://example.test" }, {}, {}, true, identity);
  assert.equal(configured.buildEvidence, "CONFIGURED");
  assert.equal(resolveQaData(undefined, {}, {}, true, identity).buildEvidence, "MISSING");
  for (const update of [{ projectId: "other" }, { requirementVersion: "1.0.0" }, { agent: "frontend" as const }]) {
    assert.equal(resolve({ ...review, ...update })["testable-build"], undefined);
  }
  for (const content of ["{}", '{"testableBuild":false}', '{"testableBuild":true,"targetBuild":"old"}']) {
    assert.equal(resolve({ ...review, artifacts: [{ ...review.artifacts[0], content }] })["testable-build"], undefined);
  }
  const qa = { ...review, agent: "tester" as const, taskId: "api-test-cases" };
  const payload = { ...identity, attempt: 1, taskId: qa.taskId, category: "planning", status: "completed",
    targetBuild: "b2", environment: "test", testScope: "API", sourceArtifactVersions: {},
    data: { cases: ["login"] }, evidenceReferences: [], artifactVersion: 1 };
  const cases = (version: number) => resolve({ ...qa, artifacts: [{
    name: "api-test-cases.json", path: "api-test-cases.json", mediaType: "application/json",
    content: JSON.stringify({ ...payload, artifactVersion: version }),
  }] });
  assert.ok(cases(1)["test-cases"]);
  assert.equal(cases(2)["test-cases"], undefined);
  const regression = qaInputs(qaById.get("regression")!, settings, {}, { "regression-scope": "login" }, true, {}, identity);
  assert.equal(regression.inputs["target-build"], "b2");
  assert.deepEqual(regression.missing, []);
});

test("QA reports preserve FAIL evidence and never combine distinct builds or environments", () => {
  const identity = { projectId: "p", runId: "r", requirementVersion: "2.0.0" };
  const result = (taskId: string, targetBuild: string, environment: string, status: string): Handoff => {
    const task = qaById.get(taskId)!;
    const file = task.outputArtifacts[0];
    return {
      ...identity, taskId, requirementId: "req", agent: "tester", summary: "",
      status: status === "FAIL" ? "changes_required" : status === "SKIPPED" ? "skipped" : "completed",
      blockers: [], openQuestions: [], nextActions: [], changedFiles: [], acceptanceCriteria: [],
      artifacts: [{ name: file, path: file, mediaType: "application/json", content: JSON.stringify({
        ...identity, taskId, targetBuild, environment, status, testScope: task.taskName, category: task.taskCategory,
        attempt: 1, artifactVersion: 1, sourceArtifactVersions: {}, evidenceReferences: ["log"], data: { cases: ["login"] },
      }) }],
    };
  };
  const api = result("api-test", "v1", "test", "FAIL");
  const ui = result("ui-test", "v1", "test", "PASS");
  const resolve = (other: Handoff, targetBuild?: string) => resolveQaData(
    { mode: "full-stack", projectType: "existing", targetBuild }, { api, other }, {}, true, identity);
  assert.equal(JSON.parse(resolve(ui).data["execution-results"])["api-test"].status, "FAIL");
  const old = result("ui-test", "v0", "test", "PASS");
  assert.equal(resolve(old).data["execution-results"], undefined);
  assert.deepEqual(Object.keys(resolve(old, "v1").results), ["api-test"]);
  assert.equal(resolve(result("ui-test", "v1", "other", "PASS")).buildEvidence, "AMBIGUOUS");
  assert.deepEqual(Object.keys(resolve(result("ui-test", "v1", "test", "SKIPPED")).results), ["api-test"]);
  assert.deepEqual(Object.keys(resolve({ ...ui, runId: "" }).results), ["api-test"]);
  assert.deepEqual(Object.keys(resolve({ ...ui, projectId: "" }).results), ["api-test"]);
  assert.deepEqual(Object.keys(resolve({ ...ui, requirementVersion: "" }).results), ["api-test"]);
  assert.deepEqual(Object.keys(resolve(result("ui-test", "", "test", "PASS")).results), ["api-test"]);
});

test("QA-only dispatch runs independent planning tasks concurrently with isolated paths", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "qa-only-"));
  process.env.AGENT_RUNS_DIR = root;
  process.env.AGENT_EXECUTABLE_ROLES = "tester";
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const { runWorkflow } = await import("../../orchestrator/workflow-engine.ts");
  const content = "# QA";
  const requirementPath = path.join(root, "qa.md");
  const requirementSnapshotPath = path.join(root, "snapshot.json");
  const workflow = defaultWorkflow({ mode: "qa-only", projectType: "existing", requirementVersion: 1,
    targetBuild: "build-1", environment: "test", targetUrl: "http://localhost:9000",
    approved: { "openapi.yaml": "openapi: 3.0.0\npaths:\n  /login: {}", "acceptance-criteria": "AC-01",
      "api-ready": '{"apiReady":true,"targetBuild":"build-1"}' } });
  const enabled = ["api-test-cases", "functional-test-cases", "api-test", "test-report"];
  workflow.disabled = QA_TASKS.filter(task => !enabled.includes(task.id)).map(task => task.id);
  await writeFile(requirementPath, content);
  await writeFile(requirementSnapshotPath, JSON.stringify({ workflow, content, version: 1, projectId: "demo" }));
  const paths: string[] = [];
  const taskIds: string[] = [];
  let active = 0, peak = 0;
  const planning = Promise.withResolvers<void>();
  const result = await runWorkflow({ runId: "qa-demo", requirementPath, requirementSnapshotPath, roles: ["tester"] },
    { info() {}, warn() {}, error() {} }, undefined, async (req): Promise<AgentRunResult> => {
      active++;
      peak = Math.max(active, peak);
      paths.push(req.runDir);
      taskIds.push(req.taskId);
      if (req.taskId.endsWith("-test-cases")) {
        if (active === 2) planning.resolve();
        await planning.promise;
      }
      active--;
      const executing = req.taskId === "api-test";
      const output = handoff(req, executing ? { verdict: "PASS", acceptanceCriteriaIds: ["AC-01"] } : { cases: ["AC-01"] });
      if (!executing) assert.equal(req.tools, "");
      return { request: req, status: "completed", exitCode: 0, handoff: output, validationErrors: [],
        startedAt: "", finishedAt: "", cli: executing ? {
          raw: { commands: [{ id: "cmd1", exitCode: 0 }] }, structuredOutput: output, resultText: "", durationMs: 1, isError: false,
          usage: null, totalCostUsd: null, sessionId: "test", permissionDenials: [],
        } : null };
    });
  assert.equal(result.status, "completed", result.message);
  assert.equal(result.stages.signoff.status, "completed");
  assert.equal(peak, 2);
  assert.equal(new Set(paths).size, 3);
  assert.ok(!taskIds.includes("test-report"), "Test Report must not call an LLM");
  const artifact = result.handoffs["api-test"].artifacts[0];
  const report = JSON.parse(await readFile(path.join(result.runDir, artifact.path), "utf8"));
  assert.equal(report.projectId, "demo");
  assert.deepEqual(report.evidenceReferences, ["cmd1"]);
  assert.ok(report.sourceArtifactVersions["api-ready"]);
  const testReport = result.handoffs["test-report"].artifacts[0];
  assert.equal(JSON.parse(testReport.content!).data.verdict, "PASS");
  await assert.rejects(storeQaArtifact(result.runDir, result.handoffs["api-test"], 0, {}, "demo"), /EEXIST|verdict/);
});
