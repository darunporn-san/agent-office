import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildContext, composePrompt } from "../../orchestrator/context-builder.ts";
import type { Handoff } from "../../orchestrator/types.ts";

const runDir = await mkdtemp(path.join(tmpdir(), "ctx-test-"));

function handoff(overrides: Partial<Handoff> = {}): Handoff {
  return {
    projectId: "agent-office",
    requirementId: "req-1",
    requirementVersion: "1.0.0",
    runId: "demo-test",
    taskId: "ba-ba",
    agent: "ba",
    status: "completed",
    summary: "BA summary",
    artifacts: [
      {
        name: "requirements.json",
        path: ".agent-office/artifacts/requirements.json",
        mediaType: "application/json",
        content: "{\"userStories\":[]}",
      },
    ],
    changedFiles: [],
    acceptanceCriteria: [],
    blockers: [],
    openQuestions: [],
    nextActions: [],
    ...overrides,
  };
}

const baseInput = {
  runId: "demo-test",
  requirementId: "req-1",
  requirementVersion: "1.0.0",
  requirement: "US-01: เพิ่มสินค้าลงตะกร้า",
  model: "haiku",
  runDir,
  handoffs: {},
};

test("BA gets requirement + shared rules + role instructions, not repo content", async () => {
  const packet = await buildContext({
    ...baseInput,
    role: "ba",
    taskId: "ba-ba",
  });

  assert.equal(packet.inputs.currentRequirement, "US-01: เพิ่มสินค้าลงตะกร้า");
  assert.ok(packet.sharedRules.includes("Shared Agent Rules"));
  assert.ok(packet.roleInstructions.includes("Business Analyst"));
  assert.ok(packet.systemPrompt.includes("BA — Business Analyst"));
  assert.ok(!("requirements" in packet.inputs), "BA must not receive SA/repo artifacts");
  assert.ok(!("architecture" in packet.inputs));

  const prompt = composePrompt(packet);
  assert.ok(prompt.includes("Shared Agent Rules"));
  assert.ok(prompt.includes("Role Instructions"));
  assert.ok(prompt.includes("US-01"));
  assert.ok(prompt.includes(JSON.stringify(packet.inputs)));
  assert.ok(!prompt.includes(JSON.stringify(packet.inputs, null, 2)));
});

test("SA gets approved requirements only, not full conversation history", async () => {
  const packet = await buildContext({
    ...baseInput,
    role: "sa",
    taskId: "sa-sa",
    handoffs: { "ba-ba": handoff() },
  });

  assert.ok(String(packet.inputs.requirements).includes("userStories"));
  assert.ok(!("currentRequirement" in packet.inputs), "SA must not get raw requirement text");
  assert.ok(!("architecture" in packet.inputs), "SA must not get unrelated artifacts");
  assert.deepEqual(packet.inputs["handoff:ba-ba"], {
    agent: "ba",
    status: "completed",
    summary: "BA summary",
    artifacts: [
      {
        name: "requirements.json",
        path: ".agent-office/artifacts/requirements.json",
        mediaType: "application/json",
      },
    ],
    changedFiles: [],
    acceptanceCriteria: [],
    blockers: [],
  });
});

test("SA can read approved artifact from disk when handoff has no content", async () => {
  const dir = path.join(runDir, ".agent-office", "artifacts");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "requirements.json"), "{\"fromDisk\":true}", "utf8");

  const packet = await buildContext({
    ...baseInput,
    role: "sa",
    taskId: "sa-sa",
    handoffs: {},
  });
  assert.equal(packet.inputs.requirements, "{\"fromDisk\":true}");
});

test("requirement delta passes previous requirements to BA", async () => {
  const packet = await buildContext({
    ...baseInput,
    role: "ba",
    taskId: "ba-ba",
    previousRequirements: "{\"old\":true}",
  });
  assert.equal(packet.inputs.previousRequirements, "{\"old\":true}");
  assert.ok(String(packet.inputs.requirementDelta).includes("previousRequirements"));
});

test("UX, QA and developers receive only their assigned slices", async () => {
  const requirements = JSON.stringify({
    "requirements.md": "## Functional Requirements\n### FR-01 Screen\nButton\n### FR-02 Database\nStorage\n## Acceptance Criteria\n### AC-01\nTap button\n### AC-02\nSave database",
    scope: { "FR-01": ["ux-ui", "frontend"], "AC-01": ["ux-ui"], "FR-02": ["backend"] },
  });
  const handoffs = {
    ba: handoff({ artifacts: [{ ...handoff().artifacts[0], content: requirements }] }),
    sa: handoff({ agent: "sa", artifacts: [
      { name: "architecture.json", path: "docs/architecture.json", mediaType: "application/json",
        content: JSON.stringify({ modules: [{ id: "screen" }, { id: "database" }] }) },
      { name: "implementation-plan.json", path: "docs/implementation-plan.json", mediaType: "application/json",
        content: JSON.stringify({ tasks: [
          { owner: "frontend", moduleIds: ["screen"], ids: ["FR-01", "AC-01"] },
          { owner: "backend", moduleIds: ["database"], ids: ["FR-02", "AC-02"] },
        ] }) },
    ] }),
  };
  const ux = await buildContext({ ...baseInput, role: "ux-ui", taskId: "ux-ui-uxui", handoffs });
  assert.match(String(ux.inputs.requirements), /Button/);
  assert.doesNotMatch(JSON.stringify(ux.inputs), /Database|Storage/);
  const qa = await buildContext({ ...baseInput, role: "tester", taskId: "test-plan-tester", handoffs });
  assert.match(String(qa.inputs.requirements), /AC-01/);
  assert.doesNotMatch(JSON.stringify(qa.inputs), /FR-02|architecture|implementationPlan/);
  const frontend = await buildContext({ ...baseInput, role: "frontend", taskId: "frontend-frontend", handoffs });
  assert.match(JSON.stringify(frontend.inputs), /screen/);
  assert.doesNotMatch(JSON.stringify(frontend.inputs), /database|FR-02|AC-02|backend/i);
});
