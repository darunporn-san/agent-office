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