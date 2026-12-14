import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  assertSafeRunId,
  expectedArtifacts,
  resolveRunDir,
} from "../../orchestrator/paths.ts";
import { loadRoles, parseRoleList, isRoleEnabled } from "../../orchestrator/config.ts";
import { ROLE_KEYS } from "../../orchestrator/types.ts";

const { runsRoot } = await import("../../src/lib/runner.ts");

test("run id validation rejects traversal and invalid characters", () => {
  assert.throws(() => assertSafeRunId("../escape"));
  assert.throws(() => assertSafeRunId("UPPER"));
  assert.throws(() => assertSafeRunId("a"));
  assert.throws(() => assertSafeRunId("a".repeat(50)));
  assert.doesNotThrow(() => assertSafeRunId("demo-shopping-cart"));
});

test("resolveRunDir stays under runs root", () => {
  const resolved = resolveRunDir("demo-test");
  assert.ok(resolved.startsWith(runsRoot()));
  assert.equal(path.basename(resolved), "demo-test");
});

test("expected artifacts per role are defined", () => {
  assert.deepEqual(expectedArtifacts("ba"), ["requirements.json"]);
  assert.ok(expectedArtifacts("sa").includes("architecture.json"));
  assert.ok(expectedArtifacts("tester").includes("test-report.json"));
});

test("role list parser validates names", () => {
  assert.deepEqual(parseRoleList("ba,sa", [...ROLE_KEYS]), ["ba", "sa"]);
  assert.throws(() => parseRoleList("ba,unknown", [...ROLE_KEYS]));
});

test("config loads fixed models and enabled team", async () => {
  const { profiles, team } = await loadRoles();
  assert.equal(profiles.ba.model, "haiku");
  assert.equal(profiles.sa.model, "sonnet");
  assert.equal(profiles.backend.model, "sonnet");
  assert.equal(profiles.ba.tools.length, 0);
  assert.ok(profiles.backend.writeAccess);
  assert.ok(isRoleEnabled(team, "ba"));
  assert.equal(typeof team.agents.devops.enabled, "boolean");
});

test("disabled role is reported by team config", async () => {
  const { team } = await loadRoles();
  const disabled = { ...team, agents: { ...team.agents, sa: { enabled: false } } };
  assert.equal(isRoleEnabled(disabled, "sa"), false);
  assert.equal(isRoleEnabled(disabled, "ba"), true);
});