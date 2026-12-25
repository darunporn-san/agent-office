import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { QA_TASKS, qaById, defaultQaTasks } from "../../src/data/qa.ts";
import { defaultWorkflow, migrateWorkflow, validWorkflow, taskWarnings } from "../../src/data/workflow.ts";
import { aggregateQa, qaInputs, qaPath, storeQaArtifact } from "../../orchestrator/qa-tasks.ts";
import type { AgentRunRequest, AgentRunResult, Handoff } from "../../orchestrator/types.ts";

test("registry has 20 unique tasks, mode defaults and legacy switches", () => {
  assert.equal(qaById.size, 20);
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
  assert.equal(taskWarnings(current, new Set(["ba"])).size, 0);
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
  assert.equal(aggregateQa({ ...inputs, "acceptance-criteria": "AC-02" }, {}, ["api-test"]).verdict, "BLOCKED");
  assert.equal(aggregateQa(inputs, { "ui-test": { taskId: "ui-test", status: "skipped", summary: "" } },
    ["api-test", "ui-test"]).verdict, "BLOCKED");
});

function handoff(req: AgentRunRequest, data: Record<string, unknown>): Handoff {
  const task = qaById.get(req.taskId)!;
  return {
    projectId: "agent-office", runId: req.runId, taskId: req.taskId, requirementId: "qa", requirementVersion: "1.0.0",
    agent: "tester", status: "completed", summary: "QA", changedFiles: [], blockers: [], openQuestions: [],
    acceptanceCriteria: [], nextActions: [], artifacts: [{
      name: task.outputArtifacts[0], path: qaPath(req.runId, task, req.attempt),
      content: JSON.stringify(data), mediaType: "application/json",
    }],
  };
}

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
    approved: { "openapi.yaml": "api", "acceptance-criteria": "AC-01", "api-ready": "ready" } });
  const enabled = ["api-test-cases", "functional-test-cases", "api-test", "test-report"];
  workflow.disabled = QA_TASKS.filter(task => !enabled.includes(task.id)).map(task => task.id);
  await writeFile(requirementPath, content);
  await writeFile(requirementSnapshotPath, JSON.stringify({ workflow, content, version: 1, projectId: "demo" }));
  const paths: string[] = [];
  let active = 0, peak = 0;
  const result = await runWorkflow({ runId: "qa-demo", requirementPath, requirementSnapshotPath, roles: ["tester"] },
    { info() {}, warn() {}, error() {} }, undefined, async (req): Promise<AgentRunResult> => {
      active++;
      peak = Math.max(active, peak);
      paths.push(req.runDir);
      await new Promise(resolve => setTimeout(resolve, 80));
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
  assert.equal(new Set(paths).size, 4);
  const artifact = result.handoffs["api-test"].artifacts[0];
  const report = JSON.parse(await readFile(path.join(result.runDir, artifact.path), "utf8"));
  assert.equal(report.projectId, "demo");
  assert.deepEqual(report.evidenceReferences, ["cmd1"]);
  assert.ok(report.sourceArtifactVersions["api-ready"]);
  await assert.rejects(storeQaArtifact(result.runDir, result.handoffs["api-test"], 0, {}, "demo"), /EEXIST|verdict/);
});
