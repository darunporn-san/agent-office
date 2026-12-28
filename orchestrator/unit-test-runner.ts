import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { unitEvidenceName, unitEvidenceProblem, validUnitTestCommand, type UnitEvidence, type UnitScope, type UnitTestCommand } from "../src/data/unit-evidence.ts";

export interface ExecResult { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; error?: string }
export type ExecFn = (argv: string[], options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv }) => Promise<ExecResult>;

const ENV_ALLOWLIST = ["PATH", "PATHEXT", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "COMSPEC"];
const SAFE_ARG = /^[\w@./:=,+-]+$/;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Identity of the development output a test run belongs to. */
export function unitSourceHash(handoff: { artifacts?: { path?: string; content?: string }[]; changedFiles?: unknown[] }) {
  return sha(JSON.stringify({
    artifacts: (handoff.artifacts ?? []).map(item => [item.path, item.content]), changedFiles: handoff.changedFiles ?? [],
  }));
}

/** The child never inherits the orchestrator environment, so provider keys and tokens cannot reach it. */
export function testEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", CI: "1" };
  for (const key of ENV_ALLOWLIST) if (source[key] !== undefined) env[key] = source[key];
  return env;
}

export function redact(text: string, source: NodeJS.ProcessEnv = process.env) {
  let out = text;
  for (const [key, value] of Object.entries(source)) {
    if (value && value.length >= 6 && /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key)) out = out.split(value).join("[REDACTED]");
  }
  return out.replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}/g, "[REDACTED]");
}

const execDefault: ExecFn = (argv, { cwd, timeoutMs, env }) => new Promise(resolve => {
  // Windows cannot run npm/pnpm/yarn shims without a shell, so arguments must then be plain tokens.
  const shell = process.platform === "win32" && !["node", "python", "python3", "dotnet", "go", "cargo"].includes(argv[0]);
  if (shell && !argv.every(arg => SAFE_ARG.test(arg))) {
    resolve({ exitCode: null, stdout: "", stderr: "", timedOut: false, error: "Command arguments are not allowed on this platform" });
    return;
  }
  execFile(argv[0], argv.slice(1), { cwd, env, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true, shell, encoding: "utf8" },
    (error, stdout, stderr) => {
      const failure = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
      resolve({
        exitCode: !failure ? 0 : typeof failure.code === "number" ? failure.code : null,
        stdout: String(stdout ?? ""), stderr: String(stderr ?? ""),
        timedOut: !!failure?.killed && !!failure.signal,
        error: failure && typeof failure.code !== "number" ? String(failure.code ?? failure.message) : undefined,
      });
    });
});

const count = (text: string, label: string) => Number(text.match(new RegExp(`^(?:ℹ|#) ${label} (\\d+)`, "m"))?.[1]);

/** Reads the framework's own summary. Anything unparseable stays undefined so it can never become VERIFIED. */
export function parseTestSummary(framework: UnitTestCommand["framework"], output: string) {
  if (framework === "node-test") {
    const total = count(output, "tests"), passed = count(output, "pass"), failed = count(output, "fail");
    const skipped = (count(output, "skipped") || 0) + (count(output, "todo") || 0);
    if ([total, passed, failed].some(Number.isNaN)) return undefined;
    return { testCount: total, passed, failed, skipped };
  }
  const line = [output.trim(), ...output.trim().split(/\r?\n/).reverse()].find(item => item.startsWith("{"));
  try {
    const data = JSON.parse(line ?? "");
    const fields = [data.numTotalTests, data.numPassedTests, data.numFailedTests].map(Number);
    if (fields.some(n => !Number.isSafeInteger(n) || n < 0)) return undefined;
    return { testCount: fields[0], passed: fields[1], failed: fields[2], skipped: Number(data.numPendingTests) || 0 };
  } catch {
    return undefined;
  }
}

export interface UnitRunInput {
  scope: UnitScope;
  config: UnitTestCommand | undefined;
  projectDir: string | undefined;
  officeDir: string; // <runDir>/.agent-office
  identity: { projectId: string; runId: string; requirementVersion: string };
  sourceHash: string;
  targetBuild?: string | null;
  exec?: ExecFn;
}

/** Runs the configured command and writes the evidence. Never calls an LLM. */
export async function runUnitTests(input: UnitRunInput): Promise<UnitEvidence> {
  const { scope, config, identity } = input;
  const base: UnitEvidence = {
    ...identity, taskId: `${scope}-unit`, scope, command: config?.command ?? [], cwd: config?.cwd ?? ".", framework: config?.framework ?? "",
    exitCode: null, testCount: 0, passed: 0, failed: 0, skipped: 0, artifactRef: "", artifactHash: "", sourceHash: input.sourceHash,
    targetBuild: input.targetBuild ?? null, status: "BLOCKED", finishedAt: "",
  };
  const finish = async (patch: Partial<UnitEvidence>, log = "") => {
    const evidence = { ...base, ...patch, finishedAt: new Date().toISOString() };
    const dir = path.join(input.officeDir, "artifacts");
    if (log) {
      const logFile = path.join(dir, "unit-tests", identity.runId, scope, "log.txt");
      await mkdir(path.dirname(logFile), { recursive: true });
      await writeFile(logFile, log, "utf8");
      evidence.artifactRef = `.agent-office/artifacts/unit-tests/${identity.runId}/${scope}/log.txt`;
      evidence.artifactHash = sha(log);
    }
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, unitEvidenceName(scope)), JSON.stringify(evidence, null, 2), "utf8");
    return evidence;
  };
  if (!config) return finish({ reason: `Missing unit test command for ${scope}` });
  if (!validUnitTestCommand(config)) return finish({ reason: `Invalid unit test command for ${scope}` });
  if (!input.projectDir || !path.isAbsolute(input.projectDir)) return finish({ reason: "Project directory is unavailable" });
  const cwd = path.resolve(input.projectDir, config.cwd ?? ".");
  if (path.relative(input.projectDir, cwd).startsWith("..") || path.isAbsolute(path.relative(input.projectDir, cwd))) {
    return finish({ reason: "Test working directory is outside the project" });
  }
  // Reuse only evidence that already matches this run, source, revision and command.
  try {
    const previous = await readFile(path.join(input.officeDir, "artifacts", unitEvidenceName(scope)), "utf8");
    const parsed = JSON.parse(previous) as UnitEvidence;
    const log = await readFile(path.join(input.officeDir, "..", parsed.artifactRef), "utf8").catch(() => undefined);
    if (!unitEvidenceProblem(previous, { ...identity, scope, sourceHash: input.sourceHash }) && log !== undefined && sha(log) === parsed.artifactHash &&
        JSON.stringify(parsed.command) === JSON.stringify(config.command)) return parsed;
  } catch { /* no reusable evidence */ }

  const result = await (input.exec ?? execDefault)(config.command, { cwd, timeoutMs: config.timeoutMs, env: testEnvironment() });
  const output = redact(`${result.stdout}\n${result.stderr}`);
  const patch: Partial<UnitEvidence> = { exitCode: result.exitCode };
  if (result.timedOut) return finish({ ...patch, status: "TIMEOUT", reason: `Unit tests exceeded ${config.timeoutMs} ms` }, output);
  if (result.error) return finish({ ...patch, status: "BLOCKED", reason: `Unit test command could not run: ${redact(result.error)}` }, output);
  const summary = parseTestSummary(config.framework, result.stdout);
  if (!summary) return finish({ ...patch, status: "UNVERIFIED", reason: "Test summary could not be read" }, output);
  Object.assign(patch, summary);
  if (result.exitCode !== 0 || summary.failed > 0) return finish({ ...patch, status: "FAILED", reason: `${summary.failed} failed, exit code ${result.exitCode}` }, output);
  if (summary.testCount < 1 || summary.passed < 1) return finish({ ...patch, status: "UNVERIFIED", reason: "No tests were executed" }, output);
  return finish({ ...patch, status: "VERIFIED" }, output);
}
