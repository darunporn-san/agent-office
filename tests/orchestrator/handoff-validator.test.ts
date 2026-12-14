import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { validateHandoff, validateSchema } from "../../orchestrator/handoff-validator.ts";
import type { Handoff } from "../../orchestrator/types.ts";

const schema = JSON.parse(
  await readFile(path.resolve("schemas/agent-handoff.schema.json"), "utf8"),
);

function makeHandoff(overrides: Partial<Handoff> = {}): Handoff {
  return {
    projectId: "agent-office",
    requirementId: "shopping-cart-requirement",
    requirementVersion: "1.0.0",
    runId: "demo-test",
    taskId: "ba-ba",
    agent: "ba",
    status: "completed",
    summary: "done",
    artifacts: [
      {
        name: "requirements.json",
        path: ".agent-office/artifacts/requirements.json",
        mediaType: "application/json",
        content: "{}",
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

const context = {
  runId: "demo-test",
  taskId: "ba-ba",
  role: "ba" as const,
  runDir: path.resolve("../agent-runs/demo-test"),
};

test("valid handoff passes schema and business checks", () => {
  assert.deepEqual(validateHandoff(makeHandoff(), schema, context), []);
});

test("schema rejects missing required fields", () => {
  const bad = { ...makeHandoff() } as unknown as Record<string, unknown>;
  delete bad.summary;
  const errors = validateHandoff(bad, schema, context);
  assert.ok(errors.some((error) => error.includes("summary")));
});

test("schema rejects unknown status", () => {
  const errors = validateHandoff(makeHandoff({ status: "bogus" as never }), schema, context);
  assert.ok(errors.some((error) => error.includes("status")));
});

test("identity mismatch is rejected", () => {
  const errors = validateHandoff(makeHandoff({ runId: "other-run" }), schema, context);
  assert.ok(errors.some((error) => error.includes("$.runId")));
});

test("path traversal is rejected", () => {
  const handoff = makeHandoff({
    artifacts: [
      {
        name: "evil",
        path: "../../../etc/passwd",
        mediaType: "text/plain",
        content: "x",
      },
    ],
  });
  const errors = validateHandoff(handoff, schema, context);
  assert.ok(errors.some((error) => error.includes("escape") || error.includes("relative")));
});

test("completed handoff requires artifact and forbids blockers", () => {
  const noArtifacts = validateHandoff(makeHandoff({ artifacts: [] }), schema, context);
  assert.ok(noArtifacts.some((error) => error.includes("artifacts")));
  const blocked = validateHandoff(
    makeHandoff({ blockers: [{ code: "X", message: "x" }] }),
    schema,
    context,
  );
  assert.ok(blocked.some((error) => error.includes("blockers")));
});

test("blocked status requires explanation", () => {
  const errors = validateHandoff(makeHandoff({ status: "blocked" }), schema, context);
  assert.ok(errors.some((error) => error.includes("must explain")));
});

test("validateSchema enforces additionalProperties", () => {
  const errors = validateSchema(
    { a: 1, extra: 2 },
    { type: "object", properties: { a: { type: "number" } }, additionalProperties: false },
  );
  assert.ok(errors.some((error) => error.includes("unexpected")));
});