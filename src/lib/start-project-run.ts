import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { agents, CHATGPT_SOL } from "@/config/agents";
import { EXECUTABLE_ROLES, isRoleEnabled, loadTeamConfig } from "../../orchestrator/config";
import { workflowStagesFor } from "../../orchestrator/workflow-engine";
import { REQUIREMENT_FILE, REQUIREMENT_RUN_SNAPSHOT, type ProjectInfo, type RequirementRunSnapshot } from "@/data/projects";
import { getDb } from "./db";
import { listRuns } from "./project-runs";
import { getTeamConfig } from "./projects-repo";
import { baselineVersion, findBaBaseline, versionedRequirement, withRequirementLock } from "./requirement-versions";
import { runDir, runsRoot, stateFile } from "./runner";
import { readRequirement, validateRequirementContent, WorkspaceError } from "./workspace";

const runFile = promisify(execFile);
const LAUNCH_TIMEOUT_MS = 30_000;
const MANUAL_RUN_STALE_MS = 30 * 60_000;
const WEB_RUN_ID = /^web-[a-f0-9-]{36}$/;

type Launch = { run_id: string; pid: number | null; started_at: number };

function getLaunch(projectId: string): Launch | undefined {
  return getDb().prepare(
    "SELECT run_id, pid, started_at FROM project_run_launches WHERE project_id = ?",
  ).get(projectId) as Launch | undefined;
}

function launchIsActive(launch: Launch): boolean {
  if (launch.pid == null) return Date.now() - launch.started_at < LAUNCH_TIMEOUT_MS;
  try {
    process.kill(launch.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function reserveLaunch(projectId: string) {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = getLaunch(projectId);
    if (current && launchIsActive(current)) {
      db.exec("COMMIT");
      return { runId: current.run_id, started: false };
    }

    const runId = `web-${randomUUID()}`;
    db.prepare(`
      INSERT INTO project_run_launches (project_id, run_id, started_at)
      VALUES (?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET run_id = excluded.run_id, pid = NULL, started_at = excluded.started_at
    `).run(projectId, runId, Date.now());
    db.exec("COMMIT");
    return { runId, started: true };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

async function runStateCommand(command: "init" | "error", runId: string, value: string, cwd: string) {
  await runFile(process.execPath, [path.join(cwd, "scripts", "agent-state.mjs"), command, runDir(runId), value], {
    cwd,
    windowsHide: true,
    timeout: 10_000,
  });
}

async function closeLaunch(projectId: string, runId: string, cwd: string, message: string) {
  try {
    const state = JSON.parse(await readFile(stateFile(runId), "utf8"));
    if (!state.finished) await runStateCommand("error", runId, message, cwd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Could not save run exit", error);
  } finally {
    getDb().prepare("DELETE FROM project_run_launches WHERE project_id = ? AND run_id = ?").run(projectId, runId);
  }
}

function launchWorkflow(projectId: string, runId: string, cwd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      "--experimental-strip-types",
      "--no-warnings",
      path.join(cwd, "orchestrator", "cli.ts"),
      "--run", runId,
      ...args,
    ], {
      cwd,
      env: { ...process.env, AGENT_RUNS_DIR: runsRoot() },
      windowsHide: true,
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
    });

    let stderr = "";
    let registered = false;
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    child.once("error", reject);
    child.once("spawn", () => {
      try {
        const updated = getDb().prepare(
          "UPDATE project_run_launches SET pid = ? WHERE project_id = ? AND run_id = ?",
        ).run(child.pid ?? null, projectId, runId);
        if (!updated.changes) throw new Error("รอบเริ่มงานถูกแทนที่ กรุณาลองอีกครั้ง");
        registered = true;
        child.unref();
        resolve();
      } catch (error) {
        child.kill();
        reject(error);
      }
    });
    child.once("close", (code, signal) => {
      if (!registered) return;
      const message = stderr.trim() || `รอบงานสิ้นสุดก่อนบันทึกผล (${signal ?? code ?? "unknown"})`;
      void closeLaunch(projectId, runId, cwd, message).catch(console.error);
    });
  });
}

export async function startProjectRun(project: ProjectInfo) {
  const current = getLaunch(project.id);
  if (current && launchIsActive(current)) return { runId: current.run_id, started: false };

  const runs = await listRuns(project);
  const manual = runs.find((run) =>
    run.active && !WEB_RUN_ID.test(run.runId) && Date.now() - run.updatedAt < MANUAL_RUN_STALE_MS,
  );
  if (manual) return { runId: manual.runId, started: false };

  if (!path.isAbsolute(project.path)) throw new WorkspaceError("โปรเจกต์นี้ยังไม่มีโฟลเดอร์", 409);
  const requirement = path.join(project.path, REQUIREMENT_FILE);
  const team = getTeamConfig(project.id);
  const globalTeam = await loadTeamConfig();
  const stages = workflowStagesFor(EXECUTABLE_ROLES.filter((role) => team?.enabled[role] && isRoleEnabled(globalTeam, role)));
  if (!stages.length) throw new WorkspaceError("เปิดใช้งาน Agent ที่รันได้ใน Configure Team ก่อนเริ่มรอบงาน", 409);
  const baModel = team?.baModel ?? agents.ba;
  const usesOpenAiApi = baModel !== agents.ba && baModel !== CHATGPT_SOL;
  if (usesOpenAiApi && stages.some((stage) => stage.role === "ba") && !process.env.OPENAI_API_KEY?.trim()) {
    throw new WorkspaceError("ตั้งค่า OPENAI_API_KEY บนเซิร์ฟเวอร์ Dashboard ก่อนรัน BA ด้วย GPT", 409);
  }

  const snapshot = await withRequirementLock(project.id, async (): Promise<RequirementRunSnapshot> => {
    const current = await readRequirement(project.path);
    if (!current.exists) throw new WorkspaceError("เพิ่ม requirement.md ก่อนเริ่มรอบงาน", 409);
    const content = validateRequirementContent(current.preview);
    const baseline = await findBaBaseline(project, runs);
    const { version } = await versionedRequirement(project, current, baseline);
    const previous = baseline && baselineVersion(project.id, baseline);
    if (version === undefined) throw new WorkspaceError("บันทึกเวอร์ชัน requirement ไม่สำเร็จ", 500);
    return {
      version,
      content,
      before: baseline && previous ? { version: previous, content: baseline.content, report: baseline.report } : undefined,
    };
  });

  const launch = reserveLaunch(project.id);
  if (!launch.started) return launch;

  const cwd = path.resolve(process.env.AGENT_OFFICE_ROOT || process.cwd());
  const snapshotFile = path.join(path.dirname(stateFile(launch.runId)), REQUIREMENT_RUN_SNAPSHOT);
  const args = [
    "--requirement", requirement,
    "--requirement-snapshot", snapshotFile,
    "--project-dir", project.path,
    "--agents", stages.map((stage) => stage.role).join(","),
  ];
  if (baModel !== agents.ba) args.push("--ba-model", baModel);
  if (stages.every((stage) => stage.role === "ba" || stage.role === "sa")) {
    args.push("--stop-after", stages[stages.length - 1].id);
  }

  try {
    await runStateCommand("init", launch.runId, requirement, cwd);
    await writeFile(snapshotFile, JSON.stringify(snapshot), { encoding: "utf8", flag: "wx" });
    await launchWorkflow(project.id, launch.runId, cwd, args);
    return launch;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await closeLaunch(project.id, launch.runId, cwd, message);
    throw error;
  }
}
