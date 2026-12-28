import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import cp from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { syncBuiltinESMExports, registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Phase 2.4: targeted regression tests for the four HIGH findings of the Phase 2.3 audit.
// Everything here is deterministic: temporary database/runs, a mocked child process and a
// mock agent runner. No LLM or provider is ever called.
const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith("/src/lib/workspace.ts")) return next(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) specifier = "../../src/" + specifier.slice(2);
    if (specifier.startsWith(".") && !path.extname(specifier)) {
      const base = specifier.startsWith("../../src/") ? import.meta.url : context.parentURL!;
      const url = new URL(specifier + ".ts", base);
      if (existsSync(fileURLToPath(url))) return next(url.href, context);
    }
    return next(specifier, context);
  },
});

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const content = "FR-01 login";
const withCriteria = JSON.stringify({ userStories: [{ id: "US-01", description: "login" }], acceptanceCriteria: [{ id: "AC-01", description: "valid" }] });
const withoutCriteria = JSON.stringify({ userStories: [{ id: "US-01", description: "login" }] });
const logger = { info() {}, warn() {}, error() {} };

test("Phase 2.4 HIGH remediation", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "phase24-"));
  process.env.AGENT_DB_PATH = path.join(root, "test.db");
  process.env.AGENT_RUNS_DIR = path.join(root, "runs");
  process.env.AGENT_OFFICE_ROOT = process.cwd();
  process.env.AGENT_CODEX_PATH = path.join(root, "disabled-codex.mjs");
  const launches: string[][] = [];
  const original = cp.spawn;
  (cp as { spawn: unknown }).spawn = function (exe: string, args: string[], ...rest: unknown[]) {
    if (args[0]?.endsWith("agent-state.mjs")) return (original as Function).call(this, exe, args, ...rest);
    const child = new EventEmitter() as EventEmitter & { stderr: PassThrough; pid: number; unref(): void };
    child.stderr = new PassThrough();
    child.pid = process.pid;
    child.unref = () => {};
    launches.push(args);
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  syncBuiltinESMExports();

  const { getDb } = await import("../../src/lib/db.ts");
  t.after(async () => {
    (cp as { spawn: unknown }).spawn = original;
    syncBuiltinESMExports();
    hooks.deregister();
    getDb().close();
    await rm(root, { recursive: true, force: true });
  });
  const { createProject, setTeamConfig } = await import("../../src/lib/projects-repo.ts");
  const { getWorkflow, saveWorkflow } = await import("../../src/lib/project-workflow.ts");
  const { GET } = await import("../../src/app/api/projects/[id]/readiness/route.ts");
  const { POST } = await import("../../src/app/api/projects/[id]/runs/route.ts");
  const { PUT: putWorkflow } = await import("../../src/app/api/projects/[id]/workflow/route.ts");
  const { findBaBaseline } = await import("../../src/lib/requirement-versions.ts");
  const { runWorkflow } = await import("../../orchestrator/workflow-engine.ts");
  const { ROLE_KEYS } = await import("../../orchestrator/types.ts");
  const { defaultWorkflow } = await import("../../src/data/workflow.ts");
  const { QA_TASKS } = await import("../../src/data/qa.ts");

  const team = (...active: string[]) => Object.fromEntries(ROLE_KEYS.map(key => [key, active.includes(key)]));
  const save = async (file: string, data: unknown) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof data === "string" ? data : JSON.stringify(data));
  };
  const agentCalls: string[] = [];
  const agent = async (request: any) => {
    agentCalls.push(request.taskId);
    const files = request.role === "ba" ? { "requirements.json": withCriteria }
      : { "architecture.json": '{"modules":[{"id":"m1"}]}', "implementation-plan.json": '{"tasks":[{"owner":"backend","api":false}]}',
        "openapi.yaml": "openapi: 3.0.0\npaths:\n  /login: {}" };
    return {
      status: "completed", request, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), cli: null, validationErrors: [],
      handoff: {
        projectId: "fixture", requirementId: "requirement", requirementVersion: "1.0.0", runId: request.runId, agent: request.role,
        taskId: request.taskId, status: "completed", summary: "fixture", changedFiles: [], acceptanceCriteria: [], blockers: [], openQuestions: [], nextActions: [],
        artifacts: Object.entries(files).map(([name, text]) => ({ name, content: text, path: ".agent-office/artifacts/" + name, mediaType: "application/json" })),
      },
    };
  };

  let counter = 0;
  async function create(name: string, activeRoles = ["ba", "sa"]) {
    const dir = path.join(root, "projects", name);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, "requirement.md");
    await writeFile(file, content);
    const project = createProject({ path: dir, name, description: "", isGit: false, branch: null, requirementFile: "requirement.md" });
    const id = project.id;
    const request = (method: string) => new Request("http://localhost/api/projects/" + id, {
      method, headers: { host: "localhost", "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
    const params = { params: Promise.resolve({ id }) };
    const get = async () => { const response = await GET(request("GET"), params); return { status: response.status, body: await response.json() as any }; };
    const start = async () => { const response = await POST(request("POST"), params); return { status: response.status, body: await response.json() as any }; };
    setTeamConfig(id, team(...activeRoles));
    const ready = await get();
    const workflow = getWorkflow(id);
    const runId = "before-" + name + "-" + ++counter;
    const office = path.join(root, "runs", runId, ".agent-office");
    const stage = { role: "BA", name: "01-ba", status: "completed", summary: "ok", at: new Date().toISOString() };
    const state = { finished: true, awaitingApproval: false, requirementPath: file, stages: [stage, { ...stage, role: "Human", name: "01-approval" }] };
    const snapshot = { projectId: id, content, version: ready.body.requirementVersion, workflow };
    const meta = { requirementPath: file, requirementVersion: "1.0.0", requirementHash: sha(content).length ? createHash("sha256").update(JSON.stringify(content)).digest("hex") : "" };
    const handoff = { projectId: id, runId, taskId: "ba-ba", agent: "ba", status: "completed", requirementVersion: "1.0.0",
      artifacts: [{ path: "requirements.json", content: withCriteria }] };
    await save(path.join(office, "state.json"), state);
    await save(path.join(office, "requirement-input.json"), snapshot);
    await save(path.join(office, "requirement-meta.json"), meta);
    await save(path.join(office, "handoffs/ba-ba.json"), handoff);
    await save(path.join(office, "context/ba-ba.json"), { model: "gpt-6.2-sol", inputs: { currentRequirement: content } });
    await save(path.join(office, "artifacts/requirements.json"), withCriteria);
    return { project, id, file, office, meta, handoff, state, stage, snapshot, workflow, get, start, runId };
  }

  // Replays the exact snapshot that admission wrote through the existing worker with a mock agent.
  async function worker(web: any, file: string, roles: string[], stopAfter?: string) {
    const snapshot = path.join(root, "runs", web.runId, ".agent-office", "requirement-input.json");
    const before = agentCalls.length;
    const result = await runWorkflow({ runId: web.runId, requirementPath: file, requirementSnapshotPath: snapshot, roles: roles as any, stopAfter } as any, logger as any, undefined, agent as any);
    return { result, calls: agentCalls.slice(before) };
  }

  await t.test("H1: approval file must carry a valid decision on every path", async () => {
    const cases: Array<[string, unknown, boolean]> = [
      ["approve", { decision: "approve" }, true],
      ["empty-object", {}, false],
      ["invalid-json", "{not json", false],
      ["missing-decision", { note: "x" }, false],
      ["null", "null", false],
      ["array", "[]", false],
      ["pending", { decision: "pending" }, false],
      ["rejected", { decision: "reject" }, false],
      ["bad-decision-type", { decision: true }, false],
    ];
    for (const [name, approval, valid] of cases) {
      const f = await create("h1-" + name, ["sa"]);
      await save(path.join(f.office, "approval.json"), approval);
      const baseline = await findBaBaseline(f.project);
      const ready = await f.get();
      const web = await f.start();
      assert.equal(!!baseline?.approved, valid, name + " baseline");
      assert.equal(ready.body.canStartRun, valid, name + " readiness");
      assert.equal(web.status, valid ? 202 : 409, name + " web admission");
      if (web.status === 202) {
        const run = await worker(web.body, f.file, ["sa"], "sa");
        assert.deepEqual(run.calls, valid ? ["sa-sa"] : [], name + " worker invocations");
      }
    }
  });

  await t.test("H1: missing approval file is accepted only with a completed approval stage", async () => {
    const f = await create("h1-missing", ["sa"]);
    assert.equal((await findBaBaseline(f.project))?.approved, true);
    assert.equal((await f.get()).body.canStartRun, true);
    await save(path.join(f.office, "state.json"), { ...f.state, stages: [f.stage] });
    assert.equal((await findBaBaseline(f.project))?.approved, false);
    const ready = await f.get();
    assert.equal(ready.body.canStartRun, false);
    assert.equal((await f.start()).status, 409);
  });

  await t.test("H1: wrong requirement hash or revision never approves", async () => {
    for (const [name, patch] of [["hash", { requirementHash: "bad" }], ["revision", { requirementVersion: "9.0.0" }]] as const) {
      const f = await create("h1-" + name, ["sa"]);
      await save(path.join(f.office, "approval.json"), { decision: "approve" });
      await save(path.join(f.office, "requirement-meta.json"), { ...f.meta, ...patch });
      assert.equal((await findBaBaseline(f.project))?.approved, false, name);
      assert.equal((await f.start()).status, 409, name);
    }
  });

  await t.test("H1: BA-enabled run keeps its approval flow", async () => {
    const f = await create("h1-ba-enabled", ["ba", "sa"]);
    const web = await f.start();
    assert.equal(web.status, 202);
  });

  await t.test("H4: invalid team data is rejected at admission", async () => {
    for (const [name, raw] of [
      ["string-enabled", { ba: "false", sa: false, "ux-ui": false, frontend: false, backend: false, reviewer: false, devops: false, tester: false }],
      ["unknown-role", { ba: true, ghost: true }],
      ["array", [true]],
      ["null", null],
    ] as const) {
      const f = await create("h4-team-" + name, ["ba"]);
      getDb().prepare("UPDATE projects SET team = ? WHERE id = ?").run(JSON.stringify(raw), f.id);
      const before = launches.length;
      const ready = await f.get();
      const web = await f.start();
      assert.equal(ready.body.canStartRun, false, name + " readiness");
      assert.ok(ready.body.blockingReasons.some((r: any) => r.code === "INVALID_TEAM"), name + " code");
      assert.equal(web.status, 409, name + " admission");
      assert.equal(launches.length, before, name + " no launch");
    }
  });

  await t.test("H4: valid team and workflow still start", async () => {
    const f = await create("h4-valid", ["ba"]);
    assert.equal((await f.start()).status, 202);
  });

  await t.test("H4: unknown dependency key is rejected by every boundary", async () => {
    const f = await create("h4-unknown-key", ["ba"]);
    const bad = { ...f.workflow, dependencies: { ...f.workflow.dependencies, ghost: [] } };
    const put = await putWorkflow(new Request("http://localhost/api/projects/" + f.id + "/workflow", {
      method: "PUT", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify(bad) }),
      { params: Promise.resolve({ id: f.id }) });
    assert.equal(put.status, 400, "save boundary");
    // Data stored by an older build or by direct writes.
    getDb().prepare("UPDATE projects SET workflow = ? WHERE id = ?").run(JSON.stringify(bad), f.id);
    const before = launches.length;
    const ready = await f.get();
    const web = await f.start();
    assert.equal(ready.status === 409 || ready.body.canStartRun === false, true, "readiness");
    assert.equal(web.status, 409, "admission");
    assert.equal(launches.length, before);
  });

  await t.test("H4: unknown disabled ids never start", async () => {
    for (const [name, change] of [
      ["unknown-disabled", (w: any) => ({ ...w, disabled: ["ghost"] })],
    ] as const) {
      const f = await create("h4-" + name, ["ba"]);
      getDb().prepare("UPDATE projects SET workflow = ? WHERE id = ?").run(JSON.stringify(change(f.workflow)), f.id);
      const before = launches.length;
      assert.equal((await f.start()).status, 409, name);
      assert.equal(launches.length, before, name);
    }
  });

  await t.test("H3: BA completed without acceptance criteria does not dispatch SA", async () => {
    for (const [name, text, expected] of [
      ["valid", withCriteria, ["ba-ba", "sa-sa"]],
      ["missing-ac", withoutCriteria, ["ba-ba"]],
      ["invalid", "{}", ["ba-ba"]],
    ] as const) {
      const f = await create("h3-" + name, ["ba", "sa"]);
      const web = await f.start();
      assert.equal(web.status, 202, name);
      const snapshot = path.join(root, "runs", web.body.runId, ".agent-office", "requirement-input.json");
      const before = agentCalls.length;
      await runWorkflow({ runId: web.body.runId, requirementPath: f.file, requirementSnapshotPath: snapshot, roles: ["ba", "sa"] as any, autoApprove: true, stopAfter: "sa" } as any,
        logger as any, undefined, (async (request: any) => {
          const out: any = await agent(request);
          if (request.role === "ba") out.handoff.artifacts[0].content = text;
          return out;
        }) as any);
      assert.deepEqual(agentCalls.slice(before), expected, name);
    }
  });

  await t.test("H3 parity: legacy CLI and Web apply the same acceptance-criteria policy", async () => {
    const cliFile = path.join(root, "cli-requirement.md");
    await writeFile(cliFile, content);
    const cases: Array<[string, (out: any) => void, boolean]> = [
      ["valid", () => {}, true],
      ["missing-ac", out => { out.handoff.artifacts[0].content = withoutCriteria; }, false],
      ["invalid", out => { out.handoff.artifacts[0].content = "{}"; }, false],
      ["unverified-partial", out => { out.handoff.artifacts[0].content = JSON.stringify({ userStories: [{ id: "US-01" }], acceptanceCriteria: [] }); }, false],
      ["wrong-revision", out => { out.handoff.requirementVersion = "9.0.0"; }, false],
      ["wrong-producer", out => { out.handoff.agent = "sa"; }, false],
    ];
    let run = 0;
    for (const [name, mutate, valid] of cases) {
      const runner = async (request: any) => {
        const out: any = await agent(request);
        if (request.role === "ba") mutate(out);
        return out;
      };
      // Legacy CLI: no project snapshot, no workflow.
      let before = agentCalls.length;
      await runWorkflow({ runId: "cli-parity-" + ++run, requirementPath: cliFile, roles: ["ba", "sa"] as any, autoApprove: true, stopAfter: "sa" } as any,
        logger as any, undefined, runner as any);
      assert.equal(agentCalls.slice(before).includes("sa-sa"), valid, "cli " + name);
      // Web: project snapshot written by admission.
      const f = await create("h3p-" + name, ["ba", "sa"]);
      const web = await f.start();
      before = agentCalls.length;
      const snapshot = path.join(root, "runs", web.body.runId, ".agent-office", "requirement-input.json");
      await runWorkflow({ runId: web.body.runId, requirementPath: f.file, requirementSnapshotPath: snapshot, roles: ["ba", "sa"] as any, autoApprove: true, stopAfter: "sa" } as any,
        logger as any, undefined, runner as any);
      assert.equal(agentCalls.slice(before).includes("sa-sa"), valid, "web " + name);
    }
  });

  await t.test("Decision 2: stored workflow migration is fingerprint-only, never reset or written back", async () => {
    const f = await create("d2-migration", ["ba"]);
    const stored = (workflow: unknown) => { getDb().prepare("UPDATE projects SET workflow = ? WHERE id = ?").run(JSON.stringify(workflow), f.id); };
    const raw = () => (getDb().prepare("SELECT workflow FROM projects WHERE id = ?").get(f.id) as { workflow: string }).workflow;
    const withEdges = (id: string, edges: string[]) => ({ ...f.workflow, dependencies: { ...f.workflow.dependencies, [id]: edges } });
    for (const [name, config] of [
      ["unknown fingerprint", withEdges("test-report", ["regression"])],
      ["custom edges", withEdges("system", ["contract"])],
      ["circular dependency", withEdges("analysis", ["criteria"])],
      ["unknown dependency", { ...f.workflow, dependencies: { ...f.workflow.dependencies, ghost: [] } }],
    ] as const) {
      stored(config);
      const before = raw();
      const launched = launches.length;
      const ready = await f.get();
      const web = await f.start();
      assert.equal(ready.status, 409, name + " readiness");
      assert.equal(ready.body.code, "INVALID_WORKFLOW", name);
      assert.equal(web.status, 409, name + " admission");
      assert.match(web.body.error, /INVALID_WORKFLOW/, name);
      assert.equal(launches.length, launched, name + " no launch");
      assert.equal(raw(), before, name + " is not written back");
    }
    // A known legacy template fingerprint keeps working.
    stored(withEdges("test-report", ["regression", "retest", "e2e-test", "functional-test"]));
    assert.equal((await f.get()).status, 200);
    assert.equal((await f.start()).status, 202);
  });

  await t.test("Decision 1: readiness reads the test runner's evidence and rejects stale or tampered evidence", async () => {
    const { runUnitTests, unitSourceHash } = await import("../../orchestrator/unit-test-runner.ts");
    const f = await create("d1-readiness", ["backend"]);
    const backend = { projectId: f.id, runId: f.runId, taskId: "backend-backend", agent: "backend", status: "completed", requirementVersion: "1.0.0",
      artifacts: [{ path: "backend-result.json", content: JSON.stringify({ targetBuild: "b1" }) }], changedFiles: [] };
    await save(path.join(f.office, "handoffs/backend-backend.json"), backend);
    await save(path.join(f.office, "state.json"), { ...f.state, stages: [...f.state.stages, { ...f.stage, role: "Backend", name: "03-backend" }] });
    await save(path.join(f.office, "approval.json"), { decision: "approve" });
    const unit = async (patch: object = {}) => runUnitTests({
      scope: "backend", config: { framework: "node-test", command: ["node", "--test"], timeoutMs: 60_000 }, projectDir: path.dirname(f.file), officeDir: f.office,
      identity: { projectId: f.id, runId: f.runId, requirementVersion: "1.0.0" }, sourceHash: unitSourceHash(backend), targetBuild: "b1",
      exec: async () => ({ exitCode: 0, stdout: "ℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ skipped 0\n", stderr: "", timedOut: false }), ...patch,
    });
    const evidenceOf = async () => (await f.get()).body.taskReadiness["backend-unit"];
    assert.equal((await evidenceOf()).completionEvidence, "UNVERIFIED", "no evidence yet: an agent flag is not enough");
    const evidence = await unit();
    assert.equal(evidence.status, "VERIFIED");
    assert.equal((await evidenceOf()).completionEvidence, "VERIFIED");
    // Wrong source: development output changed after the tests ran.
    await save(path.join(f.office, "handoffs/backend-backend.json"), { ...backend, artifacts: [{ path: "backend-result.json", content: JSON.stringify({ targetBuild: "b1", changed: true }) }] });
    assert.equal((await evidenceOf()).completionEvidence, "UNVERIFIED", "wrong source identity");
    await save(path.join(f.office, "handoffs/backend-backend.json"), backend);
    assert.equal((await evidenceOf()).completionEvidence, "VERIFIED");
    // Tampered log.
    await writeFile(path.join(f.office, "..", evidence.artifactRef), "edited");
    assert.equal((await evidenceOf()).completionEvidence, "UNVERIFIED", "tampered log");
    // Failed run.
    await rm(path.join(f.office, "artifacts"), { recursive: true, force: true });
    await save(path.join(f.office, "artifacts/requirements.json"), withCriteria);
    await unit({ exec: async () => ({ exitCode: 1, stdout: "ℹ tests 3\nℹ pass 2\nℹ fail 1\n", stderr: "", timedOut: false }) });
    assert.equal((await evidenceOf()).completionEvidence, "UNVERIFIED", "failed tests");
  });

  await t.test("H2: QA planning artifacts from another build are not reused", async () => {
    const identity = { projectId: "", runId: "", requirementVersion: "1.0.0" };
    const run = async (name: string, previousBuild: string | null, targetBuild: string | undefined) => {
      const f = await create("h2-" + name, ["tester"]);
      const qaSettings = { mode: "qa-only" as const, projectType: "existing" as const, targetBuild, environment: "test", targetUrl: "https://example.test", requirementVersion: 1,
        approved: { "acceptance-criteria": "AC-01", "openapi.yaml": "openapi: 3.0.0\npaths:\n  /login: {}", "api-ready": JSON.stringify({ apiReady: true, targetBuild: targetBuild ?? "b1" }) } };
      const config = defaultWorkflow(qaSettings);
      config.disabled = QA_TASKS.filter(task => task.id !== "api-test").map(task => task.id);
      const saved = saveWorkflow(f.id, config)!;
      identity.projectId = f.id;
      identity.runId = f.runId;
      const handoffId = "api-test-cases";
      const payload = { projectId: f.id, runId: f.runId, taskId: handoffId, requirementVersion: "1.0.0", status: "completed", attempt: 0, artifactVersion: 1,
        category: "planning", targetBuild: previousBuild, environment: "test", testScope: "API", sourceArtifactVersions: {}, data: { cases: ["old-build"] }, evidenceReferences: [] };
      const rel = `qa/${f.runId}/${handoffId}/0/api-test-cases.json`;
      await save(path.join(f.office, "artifacts", rel), payload);
      await save(path.join(f.office, "handoffs", handoffId + ".json"), { projectId: f.id, runId: f.runId, taskId: handoffId, agent: "tester", status: "completed",
        requirementVersion: "1.0.0", artifacts: [{ path: ".agent-office/artifacts/" + rel, content: JSON.stringify(payload) }] });
      await save(path.join(f.office, "state.json"), { ...f.state, stages: [...f.state.stages, { ...f.stage, role: "Tester", name: handoffId }] });
      await save(path.join(f.office, "approval.json"), { decision: "approve" });
      assert.ok(saved);
      return f;
    };
    // Same build: previous cases are valid input.
    let f = await run("same", "b1", "b1");
    assert.equal((await f.start()).status, 202, "same build");
    // Different build: readiness and admission must agree and nothing may launch.
    for (const [name, build] of [["other", "b1"], ["null-identity", null]] as const) {
      f = await run(name, build, "b2");
      const before = launches.length;
      const ready = await f.get();
      const web = await f.start();
      assert.equal(ready.body.canStartRun, false, name + " readiness");
      assert.equal(web.status, 409, name + " admission");
      assert.equal(launches.length, before, name + " no launch");
    }
  });
});
