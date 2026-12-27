import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile, unlink, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { followRunBlocker, validReadiness } from "../../src/data/readiness-response.ts";
import type { ReadinessResponse } from "../../src/data/readiness-response.ts";

// Resolve Next's source aliases in the existing native TypeScript test runner.
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (!url.endsWith("/src/lib/workspace.ts") && !url.endsWith(".tsx")) return next(url, context);
    // Native strip-types cannot strip the existing WorkspaceError parameter property.
    const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier === "next/link") return next("next/link.js", context);
    if (specifier.startsWith("@/")) specifier = "../../src/" + specifier.slice(2);
    if (specifier.startsWith(".") && !path.extname(specifier)) {
      const base = specifier.startsWith("../../src/") ? import.meta.url : context.parentURL!;
      for (const suffix of [".ts", ".tsx"]) {
        const url = new URL(specifier + suffix, base);
        if (existsSync(fileURLToPath(url))) return next(url.href, context);
      }
    }
    return next(specifier, context);
  },
});

test("readiness GET uses isolated project data, versions, active runs and approvals", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-readiness-"));
  process.env.AGENT_DB_PATH = path.join(root, "test.db");
  process.env.AGENT_RUNS_DIR = path.join(root, "runs");
  const { getDb } = await import("../../src/lib/db.ts");
  t.after(async () => {
    hooks.deregister();
    getDb().close();
    await rm(root, { recursive: true, force: true });
  });
  const { GET } = await import("../../src/app/api/projects/[id]/readiness/route.ts");
  const { createProject, setTeamConfig } = await import("../../src/lib/projects-repo.ts");
  const { getWorkflow, saveWorkflow } = await import("../../src/lib/project-workflow.ts");
  const dir = path.join(root, "project");
  await mkdir(dir);
  const project = createProject({ path: dir, name: "Fixture", description: "", isGit: false, branch: null, requirementFile: null });
  const { AgentOffice } = await import("../../src/components/AgentOffice.tsx");
  const initial = renderToStaticMarkup(createElement(AgentOffice, { project }));
  assert.match(initial, /<button[^>]+disabled=""[^>]*>Follow Run<\/button>/);
  const request = (id = project.id, host = "localhost") => GET(
    new Request("http://localhost/api/projects/" + id + "/readiness", { headers: { host } }),
    { params: Promise.resolve({ id }) },
  );
  async function read() {
    const response = await request();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    const data = await response.json() as ReadinessResponse;
    assert.ok(validReadiness(data, project.id));
    assert.equal(validReadiness(data, "other"), false);
    assert.equal(validReadiness({ ...data, taskReadiness: {} }, project.id), false);
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_CONTENT/);
    return data;
  }
  assert.equal((await request("unknown")).status, 404);
  assert.equal((await request(project.id, "remote.example")).status, 403);
  const file = path.join(dir, "requirement.md");
  assert.equal((await read()).canStartRun, false);
  for (const invalid of [" \n ", "binary\0data"]) {
    await writeFile(file, invalid);
    const data = await read();
    assert.equal(data.agentReadiness.ba.readinessStatus, "BLOCKED");
    assert.equal(data.canStartRun, false);
  }
  const content = "FR-01 PRIVATE_CONTENT";
  await writeFile(file, content);
  const ready = await read();
  assert.equal(ready.canStartRun, true);
  assert.equal(ready.agentReadiness.ba.readinessStatus, "READY");
  assert.equal(ready.taskReadiness.system.readinessStatus, "BLOCKED");
  assert.equal(followRunBlocker(ready, false, false, false), "");
  assert.ok(followRunBlocker(ready, true, false, false));
  assert.ok(followRunBlocker(ready, false, true, false));
  assert.ok(followRunBlocker(null, false, false, true));
  assert.equal((await read()).snapshotId, ready.snapshotId);
  const workflow = getWorkflow(project.id);
  saveWorkflow(project.id, { ...workflow, disabled: [...workflow.disabled, "analysis"] });
  assert.equal((await read()).canStartRun, false);
  saveWorkflow(project.id, { ...workflow, configVersion: 1 });
  setTeamConfig(project.id, { ba: false });
  assert.equal((await read()).agentReadiness.ba.readinessStatus, "DISABLED");
  setTeamConfig(project.id, { ba: true });
  const runId = "fixture-run";
  const office = path.join(root, "runs", runId, ".agent-office");
  await mkdir(path.join(office, "handoffs"), { recursive: true });
  const stage = { name: "01-ba", role: "BA", status: "completed", summary: "", at: new Date().toISOString() };
  const state = { finished: false, awaitingApproval: true, requirementPath: file, stages: [stage] };
  const saveState = () => writeFile(path.join(office, "state.json"), JSON.stringify(state));
  await saveState();
  await writeFile(path.join(office, "requirement-input.json"), JSON.stringify({
    projectId: project.id, content, version: ready.requirementVersion, workflow,
  }));
  const handoff = {
    projectId: project.id, runId, taskId: "ba-ba", agent: "ba", status: "completed", requirementVersion: ready.requirementVersion + ".0.0",
    artifacts: [{ path: "requirements.json", content: JSON.stringify({
      userStories: [{ id: "US-01", description: content }], acceptanceCriteria: [{ id: "AC-01", description: "Login" }],
    }) }],
  };
  await writeFile(path.join(office, "handoffs", "ba-ba.json"), JSON.stringify(handoff));
  const pending = await read();
  assert.equal(pending.activeRun, runId);
  assert.equal(pending.taskReadiness.system.readinessStatus, "BLOCKED");
  assert.equal(followRunBlocker(pending, true, true, true), "");
  await writeFile(path.join(office, "approval.json"), JSON.stringify({ decision: "approve" }));
  const approved = await read();
  assert.equal(approved.taskReadiness.system.readinessStatus, "READY");
  const { readinessSnapshot } = await import("../../src/lib/readiness-snapshot.ts");
  const approvalPath = path.join(office, "approval.json");
  const handoffPath = path.join(office, "handoffs", "ba-ba.json");
  const artifactPath = path.join(office, "artifacts", "requirements.json");
  await mkdir(path.dirname(artifactPath), { recursive: true });
  await writeFile(artifactPath, handoff.artifacts[0].content);
  const changeDuringRead = async (at: string, change: () => Promise<void>) => {
    await assert.rejects(readinessSnapshot(project, async name => {
      const raw = await readFile(name, "utf8").catch(() => undefined);
      if (name === at) await change();
      return raw;
    }), /Snapshot changed/);
  };
  await changeDuringRead(approvalPath, () => writeFile(approvalPath, '{"decision":"reject"}'));
  assert.equal((await read()).taskReadiness.system.readinessStatus, "BLOCKED");
  await writeFile(approvalPath, '{"decision":"approve"}');
  await changeDuringRead(handoffPath, () => writeFile(handoffPath, JSON.stringify({ ...handoff, artifacts: [] })));
  await writeFile(handoffPath, JSON.stringify(handoff));
  await changeDuringRead(artifactPath, () => writeFile(artifactPath, "{}"));
  assert.equal((await read()).taskReadiness.analysis.freshness, "STALE");
  await unlink(artifactPath);
  await changeDuringRead(approvalPath, () => writeFile(file, "FR-02"));
  await writeFile(file, content);
  await changeDuringRead(approvalPath, async () => { setTeamConfig(project.id, { ba: false }); });
  setTeamConfig(project.id, { ba: true });
  await changeDuringRead(approvalPath, async () => { saveWorkflow(project.id, getWorkflow(project.id)); });
  await changeDuringRead(approvalPath, async () => { state.finished = true; await saveState(); });
  state.finished = false;
  await saveState();
  const { findBaBaseline } = await import("../../src/lib/requirement-versions.ts");
  const { activeManualRunId } = await import("../../src/lib/start-project-run.ts");
  const digest = (raw: string) => createHash("sha256").update(JSON.stringify(raw)).digest("hex");
  const meta = { requirementPath: file, requirementHash: digest(content), requirementVersion: ready.requirementVersion + ".0.0" };
  const metaFile = path.join(office, "requirement-meta.json");
  const saveMeta = (value: typeof meta) => writeFile(metaFile, JSON.stringify(value));
  await mkdir(path.join(office, "context"), { recursive: true });
  await writeFile(path.join(office, "context", "ba-ba.json"), JSON.stringify({ inputs: { currentRequirement: content } }));
  await writeFile(artifactPath, handoff.artifacts[0].content);
  await saveMeta(meta);
  state.finished = true;
  state.awaitingApproval = false;
  await saveState();
  assert.equal((await findBaBaseline(project))?.approved, false);
  state.stages.push({ ...stage, name: "01-approval", role: "Human" });
  await saveState();
  assert.equal((await findBaBaseline(project))?.approved, true);
  setTeamConfig(project.id, { ba: false, sa: true, "ux-ui": false, backend: false, frontend: false,
    reviewer: false, devops: false, tester: false });
  assert.equal((await read()).taskReadiness.system.canRun, true);
  for (const decision of ["reject", "invalid"]) {
    await writeFile(approvalPath, JSON.stringify({ decision }));
    assert.equal((await findBaBaseline(project))?.approved, false);
    assert.equal((await read()).taskReadiness.system.canRun, false);
  }
  await writeFile(approvalPath, '{"decision":"approve"}');
  for (const update of [{ requirementHash: "bad" }, { requirementVersion: "999.0.0" }]) {
    await saveMeta({ ...meta, ...update });
    assert.equal((await findBaBaseline(project))?.approved, false);
    assert.equal((await read()).taskReadiness.system.canRun, false);
  }
  await saveMeta(meta);
  await writeFile(artifactPath, JSON.stringify({ userStories: [{ id: "US-02" }] }));
  assert.equal((await findBaBaseline(project))?.approved, false);
  assert.equal((await read()).taskReadiness.system.canRun, false);
  await unlink(artifactPath);
  await unlink(metaFile);
  state.stages.pop();
  state.finished = false;
  state.awaitingApproval = true;
  await saveState();
  setTeamConfig(project.id, { ba: true });
  const { listRuns } = await import("../../src/lib/project-runs.ts");
  assert.equal(activeManualRunId(await listRuns(project)), runId);
  assert.equal(approved.taskReadiness.analysis.executionStatus, "COMPLETED");
  assert.equal(approved.agentReadiness.ba.completedTaskCount, 2);
  const partial = { ...handoff, artifacts: [{ path: "requirements.json", content: JSON.stringify({
    userStories: [{ id: "US-01", description: "Login" }],
  }) }] };
  await writeFile(path.join(office, "handoffs", "ba-ba.json"), JSON.stringify(partial));
  const incomplete = await read();
  assert.equal(incomplete.agentReadiness.ba.completedTaskCount, 1);
  assert.equal(incomplete.taskReadiness.criteria.stageExecutionStatus, "COMPLETED");
  assert.equal(incomplete.taskReadiness.criteria.executionStatus, null);
  assert.equal(incomplete.taskReadiness.criteria.completionEvidence, "UNVERIFIED");
  assert.equal(incomplete.taskReadiness.system.canRun, false);
  await writeFile(path.join(office, "handoffs", "ba-ba.json"), JSON.stringify({ ...handoff, artifacts: [] }));
  const missing = await read();
  assert.equal(missing.agentReadiness.ba.completedTaskCount, 0);
  assert.equal(missing.taskReadiness.system.readinessStatus, "BLOCKED");
  assert.ok(missing.taskReadiness.system.missingArtifacts.includes("requirements.json"));
  await writeFile(path.join(office, "handoffs", "ba-ba.json"), JSON.stringify(handoff));
  await writeFile(file, "FR-02");
  const changed = await read();
  assert.equal(changed.activeRun, runId);
  assert.equal(changed.taskReadiness.analysis.freshness, "STALE");
  assert.equal(changed.agentReadiness.ba.completedTaskCount, 0);
  assert.equal(changed.taskReadiness.system.readinessStatus, "BLOCKED");
  assert.notEqual(changed.requirementVersion, approved.requirementVersion);
  state.finished = true;
  state.awaitingApproval = false;
  await saveState();
  const finished = await read();
  assert.equal(finished.activeRun, null);
  assert.equal(finished.canStartRun, true);
  stage.status = "failed";
  await saveState();
  const failed = await read();
  assert.equal(failed.taskReadiness.analysis.executionStatus, "FAILED");
  assert.equal(failed.agentReadiness.ba.completedTaskCount, 0);
  assert.equal(failed.taskReadiness.analysis.readinessStatus, "READY");
  setTeamConfig(project.id, { ba: false, sa: false, frontend: false, backend: false,
    tester: false, "ux-ui": false, devops: false, reviewer: false });
  assert.equal((await read()).canStartRun, false);
  await unlink(file);
  assert.equal((await read()).canStartRun, false);
  getDb().prepare("UPDATE projects SET workflow = ? WHERE id = ?").run("{}", project.id);
  const invalidWorkflow = await request();
  assert.equal(invalidWorkflow.status, 409);
  assert.equal((await invalidWorkflow.json()).code, "INVALID_WORKFLOW");
  getDb().prepare("UPDATE projects SET workflow = NULL WHERE id = ?").run(project.id);
  await changeDuringRead(approvalPath, async () => {
    getDb().prepare("DELETE FROM projects WHERE id = ?").run(project.id);
  });
  assert.equal((await request()).status, 404);
});
