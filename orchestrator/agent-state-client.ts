import { spawn } from "node:child_process";
import { AGENT_STATE_SCRIPT } from "./paths.ts";

function run(args: string[]): Promise<string> {
  const execute = () =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [AGENT_STATE_SCRIPT, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve(stdout.trim());
        else reject(new Error(`agent-state ${args[0]} failed (exit ${code}): ${stderr.trim()}`));
      });
    });

  const previous = stateChains.get(runDirArg(args)) ?? Promise.resolve();
  const next = previous.then(execute, execute);
  stateChains.set(runDirArg(args), next.catch(() => undefined));
  return next;
}

const stateChains = new Map<string, Promise<unknown>>();

function runDirArg(args: string[]): string {
  return args[1] ?? "default";
}

export async function initState(runDir: string, requirementPath?: string): Promise<void> {
  const args = ["init", runDir];
  if (requirementPath) args.push(requirementPath);
  await run(args);
}

export async function beginStage(runDir: string, stage: string, role: string): Promise<void> {
  await run(["begin", runDir, stage, role]);
}

export async function doneStage(
  runDir: string,
  stage: string,
  role: string,
  summary: string,
  failed = false,
): Promise<void> {
  const args = ["done", runDir, stage, role, summary];
  if (failed) args.push("--failed");
  await run(args);
}

export async function finishRun(
  runDir: string,
  outcome: "pass" | "fail",
  summary: string,
): Promise<void> {
  await run(["finish", runDir, outcome, summary]);
}

export async function errorRun(runDir: string, message: string): Promise<void> {
  await run(["error", runDir, message]);
}

export async function waitForApproval(
  runDir: string,
  timeoutMinutes: number,
  onHeartbeat?: () => void,
): Promise<"approve" | "reject" | "timeout"> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [AGENT_STATE_SCRIPT, "wait-approval", runDir, String(timeoutMinutes)],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let stdout = "";
    let stderr = "";
    const heartbeat = setInterval(() => onHeartbeat?.(), 2000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      onHeartbeat?.();
    });
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearInterval(heartbeat);
      reject(error);
    });
    child.on("close", (code) => {
      clearInterval(heartbeat);
      const match = stdout.match(/DECISION=(approve|reject|timeout)/);
      if (match) resolve(match[1] as "approve" | "reject" | "timeout");
      else if (code === 0) resolve("timeout");
      else reject(new Error(`wait-approval failed (exit ${code}): ${stderr.trim()}`));
    });
  });
}