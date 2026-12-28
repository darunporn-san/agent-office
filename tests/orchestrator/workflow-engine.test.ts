import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunRequest, AgentRunResult, Handoff } from "../../orchestrator/types.ts";
import { defaultWorkflow, validWorkflow } from "../../src/data/workflow.ts";

const scratchRuns = await mkdtemp(path.join(tmpdir(), "agent-runs-test-"));
const scratchProject = await mkdtemp(path.join(tmpdir(), "agent-project-test-"));
process.env.AGENT_RUNS_DIR = scratchRuns;
process.env.AGENT_OFFICE_ROOT = scratchProject;
process.env.AGENT_EXECUTABLE_ROLES = "ba,sa";

await mkdir(path.join(scratchProject, "agent-config"), { recursive: true });
await mkdir(path.join(scratchProject, ".claude", "agents"), { recursive: true });
await mkdir(path.join(scratchProject, "schemas"), { recursive: true });
await mkdir(path.join(scratchProject, "scripts"), { recursive: true });
await writeFile(path.join(scratchProject, "package.json"), "{}", "utf8");
await writeFile(
  path.join(scratchProject, "agent-config", "shared-rules.md"),
  "# Shared Agent Rules\nrule one",
  "utf8",
);
await writeFile(
  path.join(scratchProject, "agent-config", "token-budgets.json"),
  JSON.stringify({
    agents: Object.fromEntries(
      ["ba", "sa", "ux-ui", "backend", "frontend", "reviewer", "tester", "devops"].map((role) => [
        role,
        { inputTarget: 1000, outputTarget: 1000, maxRetry: 1, timeoutMs: 5000 },
      ]),
    ),
  }),
  "utf8",
);
await writeFile(
  path.join(scratchProject, "agent-config", "team.json"),
  JSON.stringify({ agents: {}, externalArtifacts: {} }),
  "utf8",
);
for (const role of ["ba", "sa", "ux-ui", "backend", "frontend", "reviewer", "tester", "devops"]) {
  await writeFile(
    path.join(scratchProject, ".claude", "agents", `${role}.md`),
    `---\nname: ${role}\n---\n# ${role} instructions`,
    "utf8",
  );
}

const realAgentState = await readFile(
  path.resolve("scripts/agent-state.mjs"),
  "utf8",
);
await writeFile(path.join(scratchProject, "scripts", "agent-state.mjs"), realAgentState, "utf8");
const schema = await readFile(path.resolve("schemas/agent-handoff.schema.json"), "utf8");
await writeFile(path.join(scratchProject, "schemas", "agent-handoff.schema.json"), schema, "utf8");
await writeFile(path.join(scratchProject, "schemas", "qa-artifact.schema.json"), await readFile("schemas/qa-artifact.schema.json"));

const { runWorkflow } = await import("../../orchestrator/workflow-engine.ts");
const { publishProjectOutputs } = await import("../../orchestrator/project-output.ts");
const { EXECUTABLE_ROLES } = await import("../../orchestrator/config.ts");

const requirementFile = path.join(scratchProject, "requirement.md");
await writeFile(requirementFile, "# Requirement v1\nเพิ่มสินค้าลงตะกร้า", "utf8");

const calls: AgentRunRequest[] = [];

const BA_OUTPUT = { role: "ba", version: 1, userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01" }] };

function makeHandoff(request: Pick<AgentRunRequest, "role" | "runId" | "taskId">): Handoff {
  const isBa = request.role === "ba";
  const name = isBa ? "requirements.json" : "architecture.json";
  return {
    projectId: "agent-office",
    requirementId: "requirement",
    requirementVersion: "1.0.0",
    runId: request.runId,
    taskId: request.taskId,
    agent: request.role,
    status: "completed",
    summary: `${request.role} done`,
    artifacts: [
      {
        name,
        path: `.agent-office/artifacts/${name}`,
        mediaType: "application/json",
        // Phase 2.4 closure: BA output must carry acceptance criteria before SA may follow (Web and CLI).
        content: JSON.stringify(isBa ? BA_OUTPUT : { role: request.role, version: 1 }),
      },
    ],
    changedFiles: [],
    acceptanceCriteria: [],
    blockers: [],
    openQuestions: [],
    nextActions: [],
  };
}

async function fakeRunner(request: AgentRunRequest): Promise<AgentRunResult> {
  calls.push(request);
  const handoff = makeHandoff(request);
  return {
    request,
    exitCode: 0,
    status: "completed",
    cli: {
      sessionId: `session-${request.role}`,
      durationMs: 10,
      isError: false,
      resultText: "{}",
      structuredOutput: handoff,
      usage: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
      totalCostUsd: 0.001,
      permissionDenials: [],
      raw: {},
    },
    handoff,
    validationErrors: [],
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  };
}

const silent = { info() {}, warn() {}, error() {} };

test("SA starts only after BA succeeds in the same run", async () => {
  const result = await runWorkflow({
    runId: "test-ba-failure-stops-sa",
    requirementPath: requirementFile,
    roles: ["ba", "sa"],
    stopAfter: "sa",
    autoApprove: true,
  }, silent, undefined, async (request) => {
    const response = await fakeRunner(request);
    return { ...response, status: "failed", handoff: null, error: "BA failed", retryable: false };
  });
  assert.equal(result.stages.ba.status, "failed");
  assert.equal(result.stages.sa.status, "blocked");
  assert.equal(result.handoffs["sa-sa"], undefined);
});

test("a complete impact assessment skips unaffected roles on an update", async () => {
  const result = await runWorkflow({
    runId: "test-impact",
    requirementPath: requirementFile,
    previousRequirementsPath: requirementFile,
    roles: ["ba", "sa"],
    stopAfter: "sa",
    autoApprove: true,
  }, silent, undefined, async (request) => {
    assert.equal(request.role, "ba");
    const response = await fakeRunner(request);
    response.handoff!.artifacts[0].content = JSON.stringify({
      "requirements.md": "### FR-01\nChange button label",
      impact: { complete: true, ids: ["FR-01"], roles: ["ux-ui", "frontend"] },
    });
    return response;
  });
  assert.equal(result.status, "completed");
  assert.equal(result.stages.sa.status, "skipped");
  assert.deepEqual(Object.keys(result.handoffs), ["ba-ba"]);
});

test("rejecting the BA requirements prevents the planning group from starting", async () => {
  const runId = "test-reject-requirements";
  const office = path.join(scratchRuns, runId, ".agent-office");
  const execution = runWorkflow({
    runId, requirementPath: requirementFile, roles: ["ba", "sa"], stopAfter: "sa",
  }, silent, undefined, fakeRunner);
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = await readFile(path.join(office, "state.json"), "utf8").then(JSON.parse).catch(() => null);
    if (state?.awaitingApproval) {
      await writeFile(path.join(office, "approval.json"), JSON.stringify({ decision: "reject" }));
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const result = await execution;
  assert.equal(result.status, "blocked");
  assert.equal(result.stages.approval.status, "blocked");
  assert.equal(result.stages.sa, undefined);
});

test("workflow toggles skip tasks and block missing dependencies without changing other tasks", async () => {
  const workflow = defaultWorkflow();
  assert.ok(validWorkflow(workflow));
  const content = await readFile(requirementFile, "utf8");
  const snapshot = path.join(scratchProject, "workflow-snapshot.json");
  workflow.disabled = ["requirement-review", "contract", "test-plan"];
  await writeFile(snapshot, JSON.stringify({ version: 1, content, workflow }));
  const result = await runWorkflow({
    runId: "test-workflow-toggles", requirementPath: requirementFile, requirementSnapshotPath: snapshot,
    roles: ["ba", "sa", "tester"], autoApprove: true, stopAfter: "sa",
  }, silent, undefined, async request => {
    const response = await fakeRunner(request);
    if (request.role === "ba") response.handoff!.artifacts[0].content = JSON.stringify({ role: "ba", version: 1 }); // no criteria
    return response;
  });
  assert.equal(result.stages["functional-test-cases"].status, "blocked");
  assert.match(result.stages["functional-test-cases"].summary, /acceptance-criteria/);
  assert.equal(result.stages["test-plan"], undefined);
  assert.equal(result.handoffs["test-plan-tester"], undefined);
  // Phase 2.4: BA output without acceptance criteria no longer dispatches SA.
  assert.equal(result.stages.sa.status, "blocked");
  assert.match(result.stages.sa.summary, /Acceptance Criteria/);
  const withCriteria = await runWorkflow({
    runId: "test-workflow-toggles-valid", requirementPath: requirementFile, requirementSnapshotPath: snapshot,
    roles: ["ba", "sa", "tester"], autoApprove: true, stopAfter: "sa",
  }, silent, undefined, async request => {
    const response = await fakeRunner(request);
    if (request.role === "ba") {
      response.handoff!.artifacts[0].content = JSON.stringify({ userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01" }] });
    }
    return response;
  });
  assert.equal(withCriteria.stages.sa.status, "completed");
  const packet = JSON.parse(await readFile(path.join(withCriteria.runDir, ".agent-office/context/sa-sa.json"), "utf8"));
  assert.deepEqual(packet.inputs.currentRequirement, undefined);
  assert.ok(packet.constraints.some((line: string) => line.includes("ห้ามทำงานที่ปิดไว้ API Contract")));
  workflow.dependencies.analysis = ["criteria"];
  assert.equal(validWorkflow(workflow), false);
});

test("BA, SA and Tester without developers only prepare test cases", async () => {
  const result = await runWorkflow({
    runId: "test-planning-only",
    requirementPath: requirementFile,
    roles: ["ba", "sa", "tester"],
    autoApprove: true,
  }, silent, undefined, async (request) => {
    const response = await fakeRunner(request);
    if (request.role === "ba") {
      response.handoff!.artifacts[0].content = JSON.stringify({
        userStories: [{ id: "US-01" }],
        acceptanceCriteria: [{ id: "AC-01", description: "Add an item" }],
      });
    }
    if (request.role === "tester") {
      assert.equal(request.taskId, "test-plan-tester");
      assert.equal(request.tools, "");
      assert.match(request.prompt, /AC-01/);
      response.handoff!.artifacts = [{
        name: "test-plan.json",
        path: ".agent-office/artifacts/test-plan.json",
        mediaType: "application/json",
        content: JSON.stringify({ cases: [{ id: "TC-01", acceptanceCriteriaIds: ["AC-01"] }] }),
      }];
    }
    return response;
  });
  assert.equal(result.status, "completed");
  assert.equal(result.stages["test-plan"].status, "completed");
  assert.equal(result.stages["test-cases"], undefined);
  assert.equal(result.stages.test, undefined);
  assert.equal(result.stages.regression, undefined);
  assert.equal(result.stages.signoff, undefined);
});

test("project selection authorizes all eight roles independently of CLI defaults", async () => {
  const workflow = defaultWorkflow();
  workflow.disabled = workflow.disabled.concat(["test-plan", "functional-test-cases", ...Object.keys(workflow.dependencies)
    .filter(id => id.includes("test") || id === "regression" || id === "automation-test-prep")]);
  // Phase 2.4: Review completion needs verified unit test evidence from a trusted project command (mocked here).
  const unit = { framework: "node-test" as const, command: ["node", "--test"], timeoutMs: 60_000 };
  workflow.unitTests = { backend: unit, frontend: unit };
  const snapshot = path.join(scratchProject, "project-selection.json");
  const content = await readFile(requirementFile, "utf8");
  await writeFile(snapshot, JSON.stringify({ projectId: "demo", version: 1, content, workflow }));
  const roles = ["ba", "sa", "ux-ui", "frontend", "backend", "reviewer", "devops", "tester"] as const;
  const seen = new Set<string>();
  const result = await runWorkflow({
    runId: "test-project-selection", requirementPath: requirementFile, requirementSnapshotPath: snapshot,
    roles: [...roles], autoApprove: true, projectDir: scratchProject,
  }, silent, undefined, async request => {
    seen.add(request.role);
    const response = await fakeRunner(request);
    response.handoff!.projectId = "demo";
    const outputs: Record<string, Record<string, unknown>> = {
      ba: { "requirements.json": { userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01" }] } },
      sa: { "architecture.json": {}, "implementation-plan.json": { tasks: [{ owner: "backend" }, { owner: "frontend" }] } },
      "ux-ui": { "design-spec.json": { screens: ["Home"] } },
      reviewer: { "review-report.json": { testableBuild: true } },
    };
    if (outputs[request.role]) response.handoff!.artifacts = Object.entries(outputs[request.role]).map(([name, value]) => ({
      name, path: ".agent-office/artifacts/" + name, mediaType: "application/json", content: JSON.stringify(value),
    }));
    if (request.role === "tester") response.handoff!.artifacts = [{
      name: "requirement-review.json", path: ".agent-office/artifacts/qa/test-project-selection/requirement-review/0/requirement-review.json",
      mediaType: "application/json", content: JSON.stringify({ findings: [] }),
    }];
    return response;
  }, async () => ({ exitCode: 0, stdout: "ℹ tests 4\nℹ pass 4\nℹ fail 0\nℹ skipped 0\n", stderr: "", timedOut: false }));
  assert.equal(result.status, "completed", result.message);
  assert.deepEqual(seen, new Set(roles));
});

test("explicit BA/SA execution scope runs only BA and SA", async () => {
  assert.deepEqual([...EXECUTABLE_ROLES], ["ba", "sa"]);

  calls.length = 0;
  const result = await runWorkflow(
    {
      runId: "test-ba-sa",
      requirementPath: requirementFile,
      roles: ["ba", "sa", "backend", "frontend"],
      stopAfter: "sa",
      autoApprove: true,
    },
    silent,
    undefined,
    fakeRunner,
  );

  assert.deepEqual(
    calls.map((call) => call.role),
    ["ba", "sa"],
  );
  assert.equal(result.stages.ba.status, "completed");
  assert.equal(result.stages.sa.status, "completed");
  const state = JSON.parse(await readFile(path.join(result.runDir, ".agent-office", "state.json"), "utf8"));
  assert.deepEqual(state.stages.map((stage: { name: string }) => stage.name), ["01-ba", "01-approval", "02-sa"]);
  // stopAfter=sa หยุดก่อน backend จึงยังไม่มี record (ไม่ execute)
  assert.equal(result.stages.backend, undefined);

  const full = await runWorkflow(
    {
      runId: "test-ba-sa-full",
      requirementPath: requirementFile,
      roles: ["ba", "sa", "backend", "frontend"],
      autoApprove: true,
    },
    silent,
    undefined,
    fakeRunner,
  );
  assert.equal(full.stages.backend.status, "skipped");
  assert.match(full.stages.backend.summary, /Phase 1–2/);
  assert.equal(calls[0].model, "gpt-6.2-sol");
  assert.equal(calls[1].model, "gpt-6.2-sol");
  assert.notEqual(calls[0].sessionId, calls[1].sessionId);
});

test("context packet and prompt contain shared rules and role instructions", async () => {
  calls.length = 0;
  await runWorkflow(
    {
      runId: "test-context",
      requirementPath: requirementFile,
      roles: ["ba", "sa"],
      stopAfter: "sa",
      autoApprove: true,
    },
    silent,
    undefined,
    fakeRunner,
  );

  for (const call of calls) {
    assert.ok(call.systemPrompt?.includes("Shared Agent Rules"));
    assert.ok(call.systemPrompt?.includes(`${call.role} instructions`));
    assert.ok(call.prompt.includes("Constraints"));
    assert.ok(call.prompt.includes("Required Output Metadata"));
  }
  const baContext = JSON.parse(
    await readFile(path.join(scratchRuns, "test-context", ".agent-office", "context", "ba-ba.json"), "utf8"),
  );
  const saContext = JSON.parse(
    await readFile(path.join(scratchRuns, "test-context", ".agent-office", "context", "sa-sa.json"), "utf8"),
  );
  assert.equal(baContext.inputs.currentRequirement.includes("Requirement v1"), true);
  assert.equal(saContext.inputs.requirements, JSON.stringify(BA_OUTPUT));
  assert.equal(saContext.inputs.currentRequirement, undefined);
  assert.equal(saContext.inputs.currentRequirement, undefined);
});

test("disabled agent is not executed and SA blocks without external artifact", async () => {
  const teamFile = path.join(scratchProject, "agent-config", "team-disabled.json");
  await writeFile(
    teamFile,
    JSON.stringify({ agents: { ba: { enabled: false } }, externalArtifacts: {} }),
    "utf8",
  );
  const previous = process.env.AGENT_TEAM_CONFIG;
  process.env.AGENT_TEAM_CONFIG = teamFile;

  try {
    calls.length = 0;
    const result = await runWorkflow(
      {
        runId: "test-disabled",
        requirementPath: requirementFile,
        roles: ["ba", "sa"],
        stopAfter: "sa",
        autoApprove: true,
      },
      silent,
      undefined,
      fakeRunner,
    );
    assert.equal(calls.length, 0, "disabled BA must not invoke CLI");
    assert.equal(result.stages.ba.status, "skipped");
    assert.equal(result.stages.sa.status, "blocked");
    assert.match(result.stages.sa.summary, /external artifact/);
  } finally {
    if (previous === undefined) delete process.env.AGENT_TEAM_CONFIG;
    else process.env.AGENT_TEAM_CONFIG = previous;
  }
});

test("external artifact requires a valid approval for the current revision when BA is disabled", async () => {
  const { createHash } = await import("node:crypto");
  const hash = (text: string) => createHash("sha256").update(JSON.stringify(text)).digest("hex");
  const runDir = path.join(scratchRuns, "test-external");
  await mkdir(path.join(runDir, ".agent-office", "artifacts"), { recursive: true });
  await writeFile(
    path.join(runDir, ".agent-office", "artifacts", "requirements.json"),
    JSON.stringify({ external: true }),
    "utf8",
  );
  const teamFile = path.join(scratchProject, "agent-config", "team-external.json");
  await writeFile(
    teamFile,
    JSON.stringify({
      agents: { ba: { enabled: false }, sa: { enabled: true } },
      externalArtifacts: {
        ba: [{ name: "requirements.json", path: ".agent-office/artifacts/requirements.json" }],
      },
    }),
    "utf8",
  );
  const previous = process.env.AGENT_TEAM_CONFIG;
  process.env.AGENT_TEAM_CONFIG = teamFile;

  try {
    calls.length = 0;
    const result = await runWorkflow(
      {
        runId: "test-external",
        requirementPath: requirementFile,
        roles: ["ba", "sa"],
        stopAfter: "sa",
        autoApprove: true,
      },
      silent,
      undefined,
      fakeRunner,
    );
    assert.equal(result.stages.sa.status, "blocked");
    assert.equal(calls.length, 0);
    const content = JSON.stringify({ userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01", description: "Login" }] });
    const config = JSON.parse(await readFile(teamFile, "utf8"));
    const entry = config.externalArtifacts.ba[0];
    const approval = {
      decision: "approve", requirementVersion: "1.0.0",
      requirementHash: hash(await readFile(requirementFile, "utf8")), artifactHash: hash(content),
    };
    const { evaluateReadiness } = await import("../../src/data/readiness.ts");
    await writeFile(path.join(runDir, entry.path), content);
    const { approvedExternalArtifact } = await import("../../src/data/execution-policy.ts");
    for (const change of [{ decision: "reject" }, { requirementVersion: "2.0.0" }, { requirementHash: "wrong" }, { artifactHash: "wrong" }, {}]) {
      entry.approval = { ...approval, ...change };
      await writeFile(teamFile, JSON.stringify(config));
      const next = await runWorkflow({
        runId: "test-external", requirementPath: requirementFile, roles: ["ba", "sa"], stopAfter: "sa", autoApprove: true,
      }, silent, undefined, fakeRunner);
      assert.equal(next.stages.sa.status, Object.keys(change).length ? "blocked" : "completed");
      const evidence = entry.approval;
      const parity = evaluateReadiness({
        workflow: defaultWorkflow(), enabled: { ba: false, sa: true }, requirementVersion: 1,
        requirement: await readFile(requirementFile, "utf8"),
        artifacts: { "requirements.json": {
          content, requirementVersion: Number(evidence.requirementVersion.split(".")[0]),
          approved: approvedExternalArtifact(evidence, "1.0.0", approval.requirementHash, hash(content), content),
        } },
      });
      assert.equal(parity.stages.get("sa")?.canRun, next.stages.sa.status === "completed");
    }
    assert.deepEqual(calls.map(call => call.role), ["sa"]);
  } finally {
    if (previous === undefined) delete process.env.AGENT_TEAM_CONFIG;
    else process.env.AGENT_TEAM_CONFIG = previous;
  }
});

test("project reuse validates the previous BA handoff and runs SA with the new run ID", async () => {
  const content = await readFile(requirementFile, "utf8");
  const baHandoff = makeHandoff({ role: "ba", taskId: "ba-ba", runId: "prior-ba" });
  // Phase 2.4: reused BA output must carry acceptance criteria before SA may follow.
  baHandoff.artifacts[0].content = JSON.stringify({ userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01" }] });
  const before = { version: 1, content, report: "# Requirements", baHandoff,
    artifacts: { "requirements.json": baHandoff.artifacts[0].content } };
  const snapshot = path.join(scratchProject, "project-ba-reuse.json");
  await writeFile(snapshot, JSON.stringify({ projectId: "demo", version: 1, content, before, workflow: defaultWorkflow() }));
  const result = await runWorkflow({
    runId: "project-reuse", requirementPath: requirementFile, requirementSnapshotPath: snapshot,
    roles: ["ba", "sa"], autoApprove: true, stopAfter: "sa",
  }, silent, undefined, async request => {
    assert.equal(request.role, "sa");
    return fakeRunner(request);
  });
  assert.equal(result.status, "completed");
  assert.equal(result.handoffs["ba-ba"].runId, "project-reuse");
  assert.match(result.stages.ba.summary, /prior-ba/);
  assert.equal(result.usage?.executions, 1);
  assert.equal(await readFile(path.join(result.runDir, ".agent-office/artifacts/requirements.json"), "utf8"),
    baHandoff.artifacts[0].content);
});

test("artifact reuse avoids second LLM call when input is unchanged", async () => {
  calls.length = 0;
  const options = {
    runId: "test-reuse",
    requirementPath: requirementFile,
    roles: ["ba", "sa"] as const,
    stopAfter: "sa",
    autoApprove: true,
  };
  const first = await runWorkflow({ ...options, roles: [...options.roles] }, silent, undefined, fakeRunner);
  assert.equal(first.stages.ba.status, "completed");
  const countAfterFirst = calls.length;

  const second = await runWorkflow({ ...options, roles: [...options.roles] }, silent, undefined, fakeRunner);
  assert.equal(calls.length, countAfterFirst, "no additional CLI calls expected");
  assert.match(second.stages.ba.summary, /reuse/);
  assert.match(second.stages.sa.summary, /reuse/);

  const forced = await runWorkflow(
    { ...options, roles: [...options.roles], force: true },
    silent,
    undefined,
    fakeRunner,
  );
  assert.ok(calls.length > countAfterFirst, "--force must call CLI again");
  assert.equal(forced.stages.ba.status, "completed");
});

test("requirement delta is passed to BA and changes artifact content", async () => {
  const previous = path.join(scratchProject, "previous-requirements.json");
  await writeFile(previous, JSON.stringify({ userStories: [{ id: "US-01" }] }), "utf8");
  const updatedRequirement = path.join(scratchProject, "requirement-v2.md");
  await writeFile(updatedRequirement, "# Requirement v2\nเพิ่มสินค้าลงตะกร้า + คูปอง", "utf8");

  calls.length = 0;
  await runWorkflow(
    {
      runId: "test-delta",
      requirementPath: updatedRequirement,
      roles: ["ba", "sa"],
      stopAfter: "sa",
      autoApprove: true,
      previousRequirementsPath: previous,
      requirementVersion: "2.0.0",
    },
    silent,
    undefined,
    fakeRunner,
  );

  const baContext = JSON.parse(
    await readFile(path.join(scratchRuns, "test-delta", ".agent-office", "context", "ba-ba.json"), "utf8"),
  );
  assert.equal(baContext.requirementVersion, "2.0.0");
  assert.ok(baContext.inputs.previousRequirements.includes("US-01"));
  assert.ok(String(baContext.inputs.requirementDelta).includes("previousRequirements"));
});

test("versioned BA runs compare the exact before and after inputs with the previous report", async () => {
  const requirementPath = path.join(scratchProject, "versioned-requirement.md");
  const snapshotPath = path.join(scratchProject, "versioned-input.json");
  const content = "# Requirement\nFR-01 ใช้คูปองได้";
  const before = {
    version: 1,
    content: "# Requirement\nFR-01 เพิ่มสินค้า",
    report: "# Previous report\nFR-01 เพิ่มสินค้า",
  };
  await writeFile(requirementPath, "This file changed after the run was queued", "utf8");
  await writeFile(snapshotPath, JSON.stringify({ version: 2, content, before }), "utf8");
  const result = await runWorkflow({
    runId: "test-versioned-ba",
    roles: ["ba"],
    stopAfter: "ba",
    requirementPath,
    requirementSnapshotPath: snapshotPath,
  }, silent, undefined, fakeRunner);
  assert.equal(result.status, "completed", result.message);
  assert.match(result.message, /v1 → v2/);
  const packet = JSON.parse(await readFile(path.join(result.runDir, ".agent-office", "context", "ba-ba.json"), "utf8"));
  assert.equal(packet.requirementVersion, "2.0.0");
  assert.equal(packet.inputs.currentRequirement, content);
  assert.equal(packet.inputs.previousRequirementInput, before.content);
  assert.equal(packet.inputs.previousRequirementVersion, "1.0.0");
  assert.equal(packet.inputs.previousRequirements, before.report);
});

test("GPT-6.2 Sol runs the BA stage through OpenAI Responses and writes the validated handoff", async (t) => {
  const runId = "ba-openai";
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });

  const artifactPath = ".agent-office/artifacts/requirements.json";
  const requirements = {
    userStories: [{ id: "US-01", requirementIds: ["FR-01"], description: "เพิ่มสินค้าลงตะกร้า" }],
    businessRules: [],
    acceptanceCriteria: [],
    edgeCases: [],
    openQuestions: [{ id: "OQ-01", question: "จำกัดจำนวนสินค้าหรือไม่?", blocking: false }],
    changes: [],
  };
  const output = {
    projectId: "agent-office",
    requirementId: "requirement",
    requirementVersion: "1.0.0",
    runId,
    taskId: "ba-ba",
    agent: "ba",
    status: "completed",
    summary: "BA done with GPT-6.2 Sol",
    artifacts: [{ name: "Business Requirements", path: artifactPath, mediaType: "application/json", content: JSON.stringify(requirements) }],
    changedFiles: [],
    acceptanceCriteria: [],
    blockers: [],
    openQuestions: [],
    nextActions: [{ task: "Review", reason: "Confirm requirements", agent: null }],
  };
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({
    id: "resp_test",
    status: "completed",
    output: [
      { type: "reasoning" },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify(output) }] },
    ],
    usage: { input_tokens: 60, input_tokens_details: { cached_tokens: 20 }, output_tokens: 10 },
  }));

  const result = await runWorkflow({
    runId, requirementPath: requirementFile, roles: ["ba", "sa"], stopAfter: "ba", baModel: "gpt-6.2-sol",
  }, silent);

  assert.equal(result.status, "completed");
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, request] = fetchMock.mock.calls[0].arguments as unknown as [string, RequestInit];
  const body = JSON.parse(request.body as string);
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(new Headers(request.headers).get("Authorization"), "Bearer test-key");
  assert.equal(body.model, "gpt-6.2-sol");
  assert.equal(body.store, false);
  assert.ok(body.input[1].content.includes("เพิ่มสินค้าลงตะกร้า"));
  assert.equal(body.text.format.strict, true);
  const nextAction = body.text.format.schema.properties.nextActions.items;
  assert.ok(nextAction.required.includes("agent"));
  assert.deepEqual(nextAction.properties.agent.type, ["string", "null"]);
  assert.deepEqual(Object.keys(result.stages), ["ba"]);
  assert.deepEqual(JSON.parse(await readFile(path.join(result.runDir, artifactPath), "utf8")), requirements);
  const markdownPath = ".agent-office/artifacts/requirements.md";
  assert.ok(result.stages.ba.artifactPaths?.includes(markdownPath));
  const markdown = await readFile(path.join(result.runDir, markdownPath), "utf8");
  assert.match(markdown, /## User Stories\n\n- \*\*US-01\*\* เพิ่มสินค้าลงตะกร้า/);
  assert.match(markdown, /  - \*\*Requirement IDs\*\* FR-01/);
  assert.match(markdown, /## Open Questions\n\n- \*\*OQ-01\*\* จำกัดจำนวนสินค้าหรือไม่\?\n  - \*\*Blocking\*\* No/);
  assert.deepEqual(result.handoffs["ba-ba"].nextActions, [{ task: "Review", reason: "Confirm requirements" }]);
  assert.equal(result.usage?.totalInputTokens, 40);
  const usage = JSON.parse(await readFile(path.join(result.runDir, ".agent-office", "usage.json"), "utf8"));
  assert.equal(usage.totalCacheReadInputTokens, 20);
  assert.equal(usage.totalCostUsd, null);
});

test("OpenAI credit exhaustion reports a billing error without retrying BA", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });

  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { type: "insufficient_quota", code: "credit_balance_exhausted" },
  }, { status: 429 }));

  const result = await runWorkflow({
    runId: "ba-no-api-credits",
    requirementPath: requirementFile,
    roles: ["ba"],
    stopAfter: "ba",
    baModel: "gpt-6.2-sol",
  }, silent);

  assert.equal(result.status, "failed");
  assert.match(result.stages.ba.summary, /OpenAI API credits exhausted/);
  assert.equal(fetchMock.mock.callCount(), 1);
  const state = JSON.parse(await readFile(path.join(result.runDir, ".agent-office", "state.json"), "utf8"));
  assert.match(state.error, /OpenAI API credits exhausted/);
});

test("ChatGPT Sol uses signed-in Codex without forwarding the API key", async (t) => {
  const runId = "ba-chatgpt-sol";
  const fakeCodex = path.join(scratchProject, "fake-codex.mjs");
  const previousPath = process.env.AGENT_CODEX_PATH;
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.AGENT_CODEX_PATH = fakeCodex;
  process.env.OPENAI_API_KEY = "test-api-key";
  t.after(() => {
    if (previousPath === undefined) delete process.env.AGENT_CODEX_PATH;
    else process.env.AGENT_CODEX_PATH = previousPath;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const handoff = makeHandoff({ role: "ba", runId, taskId: "ba-ba" });
  const saHandoff = makeHandoff({ role: "sa", runId, taskId: "sa-sa" });
  const document = "# Business Requirements\n\n## Functional Requirements\n\n- **FR-01** เพิ่มสินค้าลงตะกร้า\n\n## AC-01 เพิ่มสินค้าได้\n\nเพิ่มสินค้าแล้วแสดงในตะกร้า\n";
  handoff.artifacts[0].content = JSON.stringify({ markdown: document });
  await writeFile(fakeCodex, `
    import assert from "node:assert/strict";
    import { existsSync, readFileSync, writeFileSync } from "node:fs";
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.CODEX_API_KEY, undefined);
    const args = process.argv.slice(2);
    if (args.includes("login") && args.includes("status")) {
      writeFileSync(".agent-office/login-checked", "");
      console.log("Logged in using ChatGPT");
    } else {
      assert.ok(existsSync(".agent-office/login-checked"));
      assert.ok(args.includes("exec") && args.includes("--json") && args.includes("read-only"));
      assert.equal(args[args.indexOf("--model") + 1], "gpt-6.2-sol");
      const prompt = readFileSync(0, "utf8");
      assert.ok(prompt.includes("เพิ่มสินค้าลงตะกร้า"));
      const isSa = prompt.includes("sa-sa");
      assert.ok(args.includes('model_reasoning_effort="' + (isSa ? "medium" : "low") + '"'));
      const schema = JSON.parse(readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
      assert.ok(schema.properties.nextActions.items.required.includes("agent"));
      console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:JSON.stringify(isSa ? ${JSON.stringify(saHandoff)} : ${JSON.stringify(handoff)})}}));
      console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:52,cached_input_tokens:2,output_tokens:20}}));
    }
  `, "utf8");

  const result = await runWorkflow({
    runId, requirementPath: requirementFile, roles: ["ba", "sa"], stopAfter: "sa", autoApprove: true,
  }, silent);

  assert.equal(result.status, "completed", result.message);
  assert.equal(result.usage?.totalInputTokens, 100);
  assert.equal(result.stages.sa.status, "completed");
  const artifacts = path.join(result.runDir, ".agent-office", "artifacts");
  assert.deepEqual(JSON.parse(await readFile(path.join(artifacts, "requirements.json"), "utf8")), { markdown: document });
  assert.equal(await readFile(path.join(artifacts, "requirements.md"), "utf8"), document);
});

test("successful runs update the BA and SA documents in their agent folders", async () => {
  const projectDir = path.join(scratchProject, "publish-documents");
  await mkdir(projectDir);
  const requirementPath = path.join(projectDir, "requirement.md");
  const requirement = "# Project requirement";
  await writeFile(requirementPath, requirement, "utf8");
  const run = (runId: string) => runWorkflow({
    runId, projectDir, requirementPath, roles: ["ba", "sa"], stopAfter: "sa", autoApprove: true,
  }, silent, undefined, async (request) => {
    const result = await fakeRunner(request);
    const artifact = result.handoff!.artifacts[0];
    if (request.role === "ba") {
      artifact.name = "Business Requirements";
      artifact.path = ".agent-office/artifacts/requirements.md";
      artifact.mediaType = "text/markdown";
      artifact.content = `# Requirements\n\n${runId}\n`;
      // Phase 2.4 closure: SA needs the BA requirements.json with acceptance criteria as evidence.
      result.handoff!.artifacts.push({ name: "requirements.json", path: ".agent-office/artifacts/requirements.json", mediaType: "application/json", content: JSON.stringify(BA_OUTPUT) });
    } else {
      artifact.name = "Architecture";
      artifact.content = JSON.stringify({ revision: runId });
    }
    return result;
  });

  const first = await run("publish-docs-first");
  assert.equal(first.status, "completed", first.message);
  assert.deepEqual(first.publishedFiles, ["docs/ba/requirements.md", "docs/sa/architecture.json"]);
  const second = await run("publish-docs-second");
  assert.equal(second.status, "completed", second.message);
  assert.deepEqual((await readdir(projectDir)).sort(), ["docs", "requirement.md"]);
  assert.equal(await readFile(path.join(projectDir, "requirement.md"), "utf8"), requirement);
  assert.match(await readFile(path.join(projectDir, "docs", "ba", "requirements.md"), "utf8"), /publish-docs-second/);
  assert.deepEqual(JSON.parse(await readFile(path.join(projectDir, "docs", "sa", "architecture.json"), "utf8")), { revision: "publish-docs-second" });
  assert.match(await readFile(path.join(first.runDir, ".agent-office", "artifacts", "requirements.md"), "utf8"), /publish-docs-first/);
});

test("identically named documents retain the content of their own agent", async () => {
  const projectDir = path.join(scratchProject, "same-document-name");
  const runDir = path.join(scratchRuns, "same-document-name");
  await mkdir(projectDir);
  await mkdir(path.join(runDir, "docs"), { recursive: true });
  const requirementPath = path.join(projectDir, "requirement.md");
  await writeFile(requirementPath, "# Project requirement", "utf8");
  await writeFile(path.join(runDir, "docs", "report.md"), "# Frontend report", "utf8");
  const backend = makeHandoff({ role: "backend", runId: "same-document-name", taskId: "backend-backend" });
  const frontend = makeHandoff({ role: "frontend", runId: "same-document-name", taskId: "frontend-frontend" });
  backend.artifacts = [{ name: "Report", path: "docs/report.md", mediaType: "text/markdown", content: "# Backend report" }];
  frontend.artifacts = [{ name: "Report", path: "docs/report.md", mediaType: "text/markdown", content: "# Frontend report" }];
  backend.changedFiles = [{ path: "docs/report.md", changeType: "added" }];
  frontend.changedFiles = backend.changedFiles;

  const files = await publishProjectOutputs(projectDir, requirementPath, runDir, [backend, frontend], () => true);
  assert.deepEqual(files, ["docs/backend/report.md", "docs/frontend/report.md"]);
  assert.equal(await readFile(path.join(projectDir, "docs", "backend", "report.md"), "utf8"), "# Backend report");
  assert.equal(await readFile(path.join(projectDir, "docs", "frontend", "report.md"), "utf8"), "# Frontend report");
});

test("generated source is published at its project path without touching the requirement", async () => {
  const projectDir = path.join(scratchProject, "publish-source");
  const runDir = path.join(scratchRuns, "publish-source");
  await mkdir(projectDir);
  await mkdir(path.join(runDir, "src"), { recursive: true });
  const requirementPath = path.join(projectDir, "requirement.md");
  await writeFile(requirementPath, "# Project requirement", "utf8");
  const generated = path.join(runDir, "src", "main.ts");
  const handoff = makeHandoff({ role: "frontend", runId: "publish-source", taskId: "frontend-frontend" });
  handoff.artifacts = [];
  handoff.changedFiles = [{ path: "src/main.ts", changeType: "added" }, { path: "package.json", changeType: "added" }];
  await writeFile(generated, "export const version = 1;\n", "utf8");
  await writeFile(path.join(runDir, "package.json"), "{}", "utf8");

  assert.deepEqual(await publishProjectOutputs(projectDir, requirementPath, runDir, [handoff], () => true), ["src/main.ts", "package.json"]);
  await writeFile(generated, "export const version = 2;\n", "utf8");
  await publishProjectOutputs(projectDir, requirementPath, runDir, [handoff], () => true);
  assert.equal(await readFile(path.join(projectDir, "src", "main.ts"), "utf8"), "export const version = 2;\n");
  assert.deepEqual(await readdir(path.join(projectDir, "src")), ["main.ts"]);

  handoff.changedFiles.push({ path: "requirement.md", changeType: "modified" });
  await assert.rejects(publishProjectOutputs(projectDir, requirementPath, runDir, [handoff], () => true), /requirement\.md/);
  assert.equal(await readFile(requirementPath, "utf8"), "# Project requirement");
});

// ---- Phase 2.4 Decision 1: unit test evidence gates (deterministic runner, mock executor, no LLM) ----
type UnitExec = NonNullable<Parameters<typeof runWorkflow>[4]>;
const passing = (total = 4, pass = 4, fail = 0) => ({ exitCode: fail ? 1 : 0, stdout: `ℹ tests ${total}\nℹ pass ${pass}\nℹ fail ${fail}\nℹ skipped 0\n`, stderr: "", timedOut: false });

async function unitScenario(name: string, roles: string[], options: { unitTests?: boolean; exec?: UnitExec; tasks?: "none" | "accessibility"; onAgent?: (taskId: string) => void } = {}) {
  const workflow = defaultWorkflow();
  const keep = options.tasks === "accessibility" ? ["accessibility-test"] : [];
  workflow.disabled = Object.keys(workflow.dependencies).filter(id => (id.includes("test") || id === "regression" || id === "automation-test-prep" ||
    ["requirement-review"].includes(id)) && !id.endsWith("-unit") && !keep.includes(id));
  const unit = { framework: "node-test" as const, command: ["node", "--test"], timeoutMs: 60_000 };
  if (options.unitTests !== false) workflow.unitTests = { backend: unit, frontend: unit };
  if (options.tasks === "accessibility") {
    workflow.qa = { mode: "full-stack", projectType: "existing", requirementVersion: 1, targetBuild: "b1", environment: "test", targetUrl: "https://example.test",
      approved: { "accessibility-scope": "scope" } };
  }
  const content = await readFile(requirementFile, "utf8");
  const snapshot = path.join(scratchProject, `unit-${name}.json`);
  await writeFile(snapshot, JSON.stringify({ projectId: "demo", version: 1, content, workflow }));
  const order: string[] = [];
  const execCalls: string[][] = [];
  const agents: string[] = [];
  const result = await runWorkflow({
    runId: "unit-" + name, requirementPath: requirementFile, requirementSnapshotPath: snapshot, roles: roles as never, autoApprove: true, projectDir: scratchProject,
  }, silent, undefined, async request => {
    agents.push(request.taskId);
    order.push("agent:" + request.taskId);
    options.onAgent?.(request.taskId);
    const response = await fakeRunner(request);
    response.handoff!.projectId = "demo";
    const outputs: Record<string, Record<string, unknown>> = {
      ba: { "requirements.json": { userStories: [{ id: "US-01" }], acceptanceCriteria: [{ id: "AC-01" }] } },
      sa: { "architecture.json": {}, "implementation-plan.json": { tasks: [{ owner: "backend" }, { owner: "frontend" }] } },
      "ux-ui": { "design-spec.json": { screens: ["Home"] } },
      reviewer: { "review-report.json": { testableBuild: true } },
      frontend: { "frontend-result.json": { targetBuild: "b1", uiReady: true } },
    };
    if (outputs[request.role]) response.handoff!.artifacts = Object.entries(outputs[request.role]).map(([file, value]) => ({
      name: file, path: ".agent-office/artifacts/" + file, mediaType: "application/json", content: JSON.stringify(value),
    }));
    return response;
  }, async (argv, ctx) => {
    execCalls.push(argv);
    order.push("tests");
    return (options.exec ?? (async () => passing()))(argv, ctx);
  });
  return { result, order, execCalls, agents };
}
const ALL = ["ba", "sa", "ux-ui", "frontend", "backend", "reviewer", "devops"];

test("unit evidence: full-stack runs both scopes, Reviewer completes with VERIFIED evidence and no extra agent calls", async () => {
  const { result, execCalls, agents } = await unitScenario("full", ALL);
  assert.equal(result.stages.review.status, "completed", result.stages.review.summary);
  assert.equal(execCalls.length, 2);
  assert.deepEqual(agents.filter(id => id.includes("unit")), [], "no agent is invoked to create unit evidence");
  assert.equal(agents.filter(id => id === "review-reviewer" || id.startsWith("05-review") || id.includes("reviewer")).length, 1);
});

test("unit evidence: Reviewer starts before the unit tests finish (parallel) but cannot complete without them", async () => {
  let reviewerStarted: () => void = () => {};
  const started = new Promise<void>(resolve => { reviewerStarted = resolve; });
  let testsFinishedBeforeReviewer = false;
  const scenario = unitScenario("parallel", ALL, { onAgent: id => { if (id.includes("review")) reviewerStarted(); }, exec: async () => {
    // The test run stays open until the Reviewer has been dispatched.
    const winner = await Promise.race([started.then(() => "reviewer"), new Promise(resolve => setTimeout(() => resolve("timeout"), 5000))]);
    testsFinishedBeforeReviewer = winner !== "reviewer";
    return passing();
  } });
  const { result, order } = await scenario;
  assert.equal(testsFinishedBeforeReviewer, false, "tests were still running when the Reviewer was dispatched");
  assert.ok(order.findIndex(item => item.startsWith("agent:") && item.includes("review")) >= 0);
  assert.equal(result.stages.review.status, "completed");
});

test("unit evidence: failed, zero-test and invalid runs block Review completion; Reviewer was still invoked once", async () => {
  for (const [name, exec] of [
    ["failed", async () => passing(4, 3, 1)],
    ["zero", async () => passing(0, 0, 0)],
    ["invalid", async () => ({ exitCode: 0, stdout: "ok", stderr: "", timedOut: false })],
    ["timeout", async () => ({ exitCode: null, stdout: "", stderr: "", timedOut: true })],
  ] as const) {
    const { result, agents } = await unitScenario("bad-" + name, ALL, { exec });
    assert.equal(result.stages.review.status, "blocked", name);
    assert.match(result.stages.review.summary, /Unit test evidence required/, name);
    assert.equal(agents.filter(id => id.includes("review")).length, 1, name);
  }
});

test("unit evidence: a missing test command blocks with a reason and never runs anything", async () => {
  const { result, execCalls } = await unitScenario("no-command", ALL, { unitTests: false });
  assert.equal(result.stages.review.status, "blocked");
  assert.match(result.stages.review.summary, /Missing unit test command for (backend|frontend)/);
  assert.equal(execCalls.length, 0);
});

test("unit evidence: a disabled unit task or out-of-scope role is not required", async () => {
  const workflow = defaultWorkflow();
  assert.ok(workflow.unitTests === undefined);
  const { result, execCalls } = await unitScenario("qa-only", ["tester"]);
  assert.equal(execCalls.length, 0, "QA-only scope has no development unit tests");
  assert.notEqual(result.stages.review?.status, "blocked");
});

test("unit evidence: QA that needs a verified build waits for verified evidence", async () => {
  const roles = [...ALL, "tester"];
  const blocked = await unitScenario("qa-gate-bad", roles, { tasks: "accessibility", exec: async () => passing(4, 3, 1) });
  assert.equal(blocked.result.stages["accessibility-test"]?.status, "blocked");
  assert.match(blocked.result.stages["accessibility-test"].summary, /unit test evidence/);
  assert.ok(!blocked.agents.includes("accessibility-test"), "QA agent is not invoked without verified evidence");
  const verified = await unitScenario("qa-gate-ok", roles, { tasks: "accessibility" });
  assert.ok(verified.agents.includes("accessibility-test"), "QA agent starts once evidence is verified");
});

test("cleanup scratch dirs", async () => {
  await rm(scratchRuns, { recursive: true, force: true });
  await rm(scratchProject, { recursive: true, force: true });
});
