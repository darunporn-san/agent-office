import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunRequest, AgentRunResult, Handoff } from "../../orchestrator/types.ts";

const scratchRuns = await mkdtemp(path.join(tmpdir(), "agent-runs-test-"));
const scratchProject = await mkdtemp(path.join(tmpdir(), "agent-project-test-"));
process.env.AGENT_RUNS_DIR = scratchRuns;
process.env.AGENT_OFFICE_ROOT = scratchProject;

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

const { runWorkflow } = await import("../../orchestrator/workflow-engine.ts");
const { EXECUTABLE_ROLES } = await import("../../orchestrator/config.ts");

const requirementFile = path.join(scratchProject, "requirement.md");
await writeFile(requirementFile, "# Requirement v1\nเพิ่มสินค้าลงตะกร้า", "utf8");

const calls: AgentRunRequest[] = [];

function makeHandoff(request: AgentRunRequest): Handoff {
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
        content: JSON.stringify({ role: request.role, version: 1 }),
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

test("phase 1-2 executes only BA and SA", async () => {
  assert.deepEqual([...EXECUTABLE_ROLES], ["ba", "sa"]);

  calls.length = 0;
  const result = await runWorkflow(
    {
      runId: "test-ba-sa",
      requirementPath: requirementFile,
      roles: ["ba", "sa", "backend", "frontend"],
      stopAfter: "sa",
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
  assert.equal(calls[0].model, "haiku");
  assert.equal(calls[1].model, "sonnet");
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
  assert.equal(saContext.inputs.requirements, JSON.stringify({ role: "ba", version: 1 }));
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

test("external artifact allows SA to run when BA is disabled", async () => {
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
      },
      silent,
      undefined,
      fakeRunner,
    );
    assert.deepEqual(
      calls.map((call) => call.role),
      ["sa"],
    );
    assert.equal(result.stages.sa.status, "completed");
  } finally {
    if (previous === undefined) delete process.env.AGENT_TEAM_CONFIG;
    else process.env.AGENT_TEAM_CONFIG = previous;
  }
});

test("artifact reuse avoids second LLM call when input is unchanged", async () => {
  calls.length = 0;
  const options = {
    runId: "test-reuse",
    requirementPath: requirementFile,
    roles: ["ba", "sa"] as const,
    stopAfter: "sa",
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

test("cleanup scratch dirs", async () => {
  await rm(scratchRuns, { recursive: true, force: true });
  await rm(scratchProject, { recursive: true, force: true });
});