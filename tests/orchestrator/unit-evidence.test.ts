import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseTestSummary, redact, runUnitTests, testEnvironment, unitSourceHash, type ExecFn } from "../../orchestrator/unit-test-runner.ts";
import { requiredUnitScopes, unitEvidenceProblem, validUnitTests, type UnitTestCommand } from "../../src/data/unit-evidence.ts";

// Phase 2.4 Decision 1: the orchestrator builds unit test evidence from a real (here: mocked) test run.
const config: UnitTestCommand = { framework: "node-test", command: ["node", "--test"], timeoutMs: 60_000 };
const summary = (total: number, pass: number, fail: number, skipped = 0) =>
  `ℹ tests ${total}\nℹ suites 0\nℹ pass ${pass}\nℹ fail ${fail}\nℹ cancelled 0\nℹ skipped ${skipped}\nℹ todo 0\n`;
const ok = (stdout: string, exitCode: number | null = 0): ExecFn => async () => ({ exitCode, stdout, stderr: "", timedOut: false });
const identity = { projectId: "p1", runId: "run-1", requirementVersion: "1.0.0" };
const sourceHash = "b".repeat(64);

async function scenario(t: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "unit-evidence-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDir = path.join(root, "project");
  await mkdir(path.join(projectDir, "packages", "api"), { recursive: true });
  const officeDir = path.join(root, "run", ".agent-office");
  return { projectDir, officeDir, run: (patch: Partial<Parameters<typeof runUnitTests>[0]>) =>
    runUnitTests({ scope: "backend", config, projectDir, officeDir, identity, sourceHash, exec: ok(summary(3, 3, 0)), ...patch }) };
}

test("valid run produces VERIFIED evidence with hashed log", async t => {
  const s = await scenario(t);
  const evidence = await s.run({});
  assert.equal(evidence.status, "VERIFIED");
  assert.deepEqual([evidence.testCount, evidence.passed, evidence.failed, evidence.exitCode], [3, 3, 0, 0]);
  const log = await readFile(path.join(s.officeDir, "..", evidence.artifactRef), "utf8");
  assert.equal(createHash("sha256").update(log).digest("hex"), evidence.artifactHash);
  assert.equal(unitEvidenceProblem(await readFile(path.join(s.officeDir, "artifacts", "unit-test-evidence-backend.json"), "utf8"),
    { ...identity, scope: "backend", sourceHash }), undefined);
});

test("failed, zero-test, unreadable, timeout and missing-command runs are never VERIFIED", async t => {
  const s = await scenario(t);
  const cases: Array<[string, Partial<Parameters<typeof runUnitTests>[0]>, string]> = [
    ["failed test", { exec: ok(summary(3, 2, 1), 1) }, "FAILED"],
    ["exit 1 without failures", { exec: ok(summary(3, 3, 0), 1) }, "FAILED"],
    ["zero tests executed (exit code 0)", { exec: ok(summary(0, 0, 0)) }, "UNVERIFIED"],
    ["only skipped", { exec: ok(summary(2, 0, 0, 2)) }, "UNVERIFIED"],
    ["unreadable summary", { exec: ok("all good\n") }, "UNVERIFIED"],
    ["timeout", { exec: async () => ({ exitCode: null, stdout: "", stderr: "", timedOut: true }) }, "TIMEOUT"],
    ["missing command", { config: undefined }, "BLOCKED"],
    ["executable outside allow list", { config: { ...config, command: ["bash", "-c", "echo"] } }, "BLOCKED"],
    ["working directory outside the project", { config: { ...config, cwd: "../escape" } }, "BLOCKED"],
    ["spawn failure", { exec: async () => ({ exitCode: null, stdout: "", stderr: "", timedOut: false, error: "ENOENT" }) }, "BLOCKED"],
  ];
  for (const [name, patch, status] of cases) {
    const evidence = await s.run({ identity: { ...identity, runId: "run-" + name.replace(/\W/g, "") }, ...patch });
    assert.equal(evidence.status, status, name);
    assert.ok(unitEvidenceProblem(JSON.stringify(evidence)), name);
  }
  const missing = await s.run({ config: undefined, identity: { ...identity, runId: "run-missing" } });
  assert.match(missing.reason!, /Missing unit test command for backend/);
});

test("evidence is rejected for another revision, build, source, run or scope", async t => {
  const s = await scenario(t);
  const evidence = await s.run({ targetBuild: "b1" });
  const text = JSON.stringify(evidence);
  const expected = { ...identity, scope: "backend" as const, sourceHash, targetBuild: "b1" };
  assert.equal(unitEvidenceProblem(text, expected), undefined);
  assert.match(unitEvidenceProblem(text, { ...expected, requirementVersion: "2.0.0" })!, /revision/);
  assert.match(unitEvidenceProblem(text, { ...expected, targetBuild: "b2" })!, /build/);
  assert.match(unitEvidenceProblem(text, { ...expected, sourceHash: "c".repeat(64) })!, /source/);
  assert.match(unitEvidenceProblem(text, { ...expected, runId: "other" })!, /another run/);
  assert.match(unitEvidenceProblem(text, { ...expected, scope: "frontend" })!, /scope/);
  assert.ok(unitEvidenceProblem(JSON.stringify({ ...evidence, testCount: 0 })));
  assert.ok(unitEvidenceProblem(JSON.stringify({ ...evidence, artifactHash: "x" })));
  assert.ok(unitEvidenceProblem("{}"));
  assert.ok(unitEvidenceProblem(undefined));
});

test("verified evidence is reused only for the same source and command", async t => {
  const s = await scenario(t);
  let calls = 0;
  const exec: ExecFn = async () => { calls++; return { exitCode: 0, stdout: summary(2, 2, 0), stderr: "", timedOut: false }; };
  await s.run({ exec });
  await s.run({ exec });
  assert.equal(calls, 1, "same source reuses the verified evidence");
  await s.run({ exec, sourceHash: "d".repeat(64) });
  assert.equal(calls, 2, "changed source re-runs");
  await s.run({ exec, sourceHash: "d".repeat(64), config: { ...config, command: ["node", "--test", "x"] } });
  assert.equal(calls, 3, "changed command re-runs");
});

test("command comes from trusted configuration only, with no shell, secrets or full-log exposure", async t => {
  assert.ok(validUnitTests({ backend: config }));
  for (const bad of [
    { backend: { ...config, command: ["rm", "-rf", "."] } }, { backend: { ...config, command: [] } },
    { backend: { ...config, command: ["node", "a\nb"] } }, { backend: { ...config, timeoutMs: 1 } },
    { backend: { ...config, cwd: "/etc" } }, { backend: { ...config, cwd: "a/../../b" } }, { backend: { ...config, framework: "shell" } },
    { ghost: config }, [config], "npm test",
  ]) assert.equal(validUnitTests(bad), false, JSON.stringify(bad));
  const secretKey = "UNIT_TEST_API_TOKEN";
  process.env[secretKey] = "super-secret-value-123";
  t.after(() => { delete process.env[secretKey]; });
  assert.equal(testEnvironment()[secretKey], undefined, "the child never inherits secrets");
  assert.equal(redact("log super-secret-value-123 sk-abcdefghijklmnopqrstuv end"), "log [REDACTED] [REDACTED] end");
  const s = await scenario(t);
  const evidence = await s.run({ exec: ok(summary(1, 1, 0) + "token=super-secret-value-123\n") });
  const log = await readFile(path.join(s.officeDir, "..", evidence.artifactRef), "utf8");
  assert.doesNotMatch(log, /super-secret-value-123/);
  assert.doesNotMatch(JSON.stringify(evidence), /super-secret-value-123/);
});

test("summaries are read from the framework output and scope follows the project", () => {
  assert.deepEqual(parseTestSummary("node-test", summary(5, 4, 0, 1)), { testCount: 5, passed: 4, failed: 0, skipped: 1 });
  assert.deepEqual(parseTestSummary("jest-json", 'noise\n{"numTotalTests":3,"numPassedTests":3,"numFailedTests":0,"numPendingTests":0}'),
    { testCount: 3, passed: 3, failed: 0, skipped: 0 });
  assert.equal(parseTestSummary("jest-json", "not json"), undefined);
  assert.equal(parseTestSummary("node-test", ""), undefined);
  const all = { backend: true, frontend: true };
  assert.deepEqual(requiredUnitScopes(all, []), ["backend", "frontend"]);
  assert.deepEqual(requiredUnitScopes({ backend: true }, []), ["backend"]);
  assert.deepEqual(requiredUnitScopes({ frontend: true }, []), ["frontend"]);
  assert.deepEqual(requiredUnitScopes(all, ["backend-unit"]), ["frontend"]);
  assert.deepEqual(requiredUnitScopes({ tester: true }, []), []);
  assert.equal(unitSourceHash({ artifacts: [{ path: "a", content: "1" }] }), unitSourceHash({ artifacts: [{ path: "a", content: "1" }] }));
  assert.notEqual(unitSourceHash({ artifacts: [{ path: "a", content: "1" }] }), unitSourceHash({ artifacts: [{ path: "a", content: "2" }] }));
});
