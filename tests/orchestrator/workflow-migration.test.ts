import test from "node:test";
import assert from "node:assert/strict";
import { defaultWorkflow, migrateWorkflow, validWorkflow } from "../../src/data/workflow.ts";

// Phase 2.4 Decision 2: fingerprint-only legacy migration. Invalid configs are rejected, never reset.
test("stored workflow migration: fingerprint-only", () => {
  const current = defaultWorkflow();

  // Valid legacy config: migrated (existing contract, also covered by qa-tasks.test.ts).
  const legacy = { ...current, disabled: ["functional"], dependencies: { functional: [], "api-cases": [] }, positions: { functional: { x: 23, y: 12 } } };
  assert.ok(validWorkflow(migrateWorkflow(legacy)));

  // Unknown dependency key and unknown disabled id: rejected, never dropped silently.
  assert.throws(() => migrateWorkflow({ ...current, dependencies: { ...current.dependencies, ghost: [] } }), /Invalid stored workflow/);
  assert.throws(() => migrateWorkflow({ ...current, disabled: ["ghost"] }), /Invalid stored workflow/);

  // Known legacy template fingerprint: migrates.
  const known = { ...current, dependencies: { ...current.dependencies, "test-report": ["regression", "retest", "e2e-test", "functional-test"] } };
  assert.equal(validWorkflow(known), false);
  assert.ok(validWorkflow(migrateWorkflow(known)));

  // Real stored legacy template B (QA execution tasks also waited on review): migrates as a whole.
  const legacyB = { ...current, dependencies: { ...current.dependencies,
    "functional-test": ["functional-test-cases", "review"], "integration-test": ["integration-test-cases", "review"],
    "e2e-test": ["e2e-test-cases", "review"], "analytics-test": ["review"], regression: ["review"],
    "test-report": ["regression", "retest", "e2e-test", "functional-test"] } };
  assert.equal(validWorkflow(legacyB), false);
  assert.deepEqual(migrateWorkflow(legacyB).dependencies, current.dependencies);
  // A partial or customised mix of legacy templates is not a known template.
  assert.throws(() => migrateWorkflow({ ...legacyB, dependencies: { ...legacyB.dependencies, regression: [] } }), /Invalid stored workflow/);
  assert.throws(() => migrateWorkflow({ ...legacyB, dependencies: { ...legacyB.dependencies, system: ["contract"] } }), /Invalid stored workflow/);
  assert.throws(() => migrateWorkflow({ ...current, dependencies: { ...current.dependencies, regression: ["review"] } }), /Invalid stored workflow/);

  // Unknown fingerprint, custom edges and circular edges: rejected (no silent reset).
  for (const [id, edges] of [["test-report", ["regression"]], ["analysis", ["criteria"]], ["system", ["contract"]]] as const) {
    assert.throws(() => migrateWorkflow({ ...current, dependencies: { ...current.dependencies, [id]: edges } }), /Invalid stored workflow/, id);
  }
  // A legacy-id config that also carries custom edges for a current task is rejected too.
  assert.throws(() => migrateWorkflow({ ...legacy, dependencies: { ...legacy.dependencies, analysis: ["criteria"] } }), /Invalid stored workflow/);
});
