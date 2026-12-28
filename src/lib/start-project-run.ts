import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ROLE_KEYS } from "../../orchestrator/types";
import { workflowStagesFor } from "../../orchestrator/workflow-engine";
import { REQUIREMENT_FILE, REQUIREMENT_RUN_SNAPSHOT, type ProjectInfo, type RequirementRunSnapshot } from "@/data/projects";
import { getDb } from "./db";
import { listRuns } from "./project-runs";
import { getTeamConfig, hasValidTeamConfig } from "./projects-repo";
import { baselineVersion, findBaBaseline, versionedRequirement, withRequirementLock } from "./requirement-versions";
import { runDir, runsRoot, stateFile } from "./runner";
import { readRequirement, validateRequirementContent, WorkspaceError } from "./workspace";
import { getWorkflow } from "./project-workflow";
import { TASKS, taskWarnings } from "@/data/workflow";
import { approvalPolicy } from "@/data/execution-policy";
import { QA_TASKS, qaInScope } from "@/data/qa";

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

export function activeLaunchId(projectId: string) {
  const current = getLaunch(projectId);
  if (current && launchIsActive(current)) return current.run_id;
}

export function activeManualRunId(runs: Awaited<ReturnType<typeof listRuns>>) {
  const manual = runs.find((run) =>
    run.active && !WEB_RUN_ID.test(run.runId) && Date.now() - run.updatedAt < MANUAL_RUN_STALE_MS,
  );
  return manual?.runId;
}

export async function startProjectRun(project: ProjectInfo) {
  const current = activeLaunchId(project.id);
  if (current) return { runId: current, started: false };

  const runs = await listRuns(project);
  const active = activeManualRunId(runs);
  if (active) return { runId: active, started: false };

  if (!path.isAbsolute(project.path)) throw new WorkspaceError("โปรเจกต์นี้ยังไม่มีโฟลเดอร์", 409);
  const requirement = path.join(project.path, REQUIREMENT_FILE);
  // Validate raw stored data first. getTeamConfig/getWorkflow normalise for display and must not
  // decide admission on their own.
  if (!hasValidTeamConfig(project.id)) throw new WorkspaceError("INVALID_TEAM · ตรวจสอบ Configure Team ก่อนเริ่มรอบงาน", 409);
  let workflow: ReturnType<typeof getWorkflow>;
  try {
    workflow = getWorkflow(project.id);
  } catch {
    throw new WorkspaceError("INVALID_WORKFLOW · ตรวจสอบ Workflow Configuration ก่อนเริ่มรอบงาน", 409);
  }
  const team = getTeamConfig(project.id);
  const stages = workflowStagesFor(ROLE_KEYS.filter(role => team?.enabled[role]), true);
  const selected = stages.filter((stage) => stage.role !== "tester" && TASKS.some((task) => task.stage === stage.id && !workflow.disabled.includes(task.id)));
  const hasDev = stages.some((stage) => ["frontend", "backend"].includes(stage.role));
  const qa = stages.some((stage) => stage.role === "tester") && QA_TASKS.some((task) =>
    !workflow.disabled.includes(task.id) && qaInScope(task.id, true, hasDev, workflow.qa));
  if (!stages.length) throw new WorkspaceError("เปิดใช้งาน Agent ที่รันได้ใน Configure Team ก่อนเริ่มรอบงาน", 409);
  if (!selected.length && !qa) throw new WorkspaceError("เปิด Task ที่รันได้ใน Workflow ก่อนเริ่มรอบงาน", 409);
  const snapshot = await withRequirementLock(project.id, async (): Promise<RequirementRunSnapshot> => {
    const current = await readRequirement(project.path);
    if (!current.exists) throw new WorkspaceError("เพิ่ม requirement.md ก่อนเริ่มรอบงาน", 409);
    const content = validateRequirementContent(current.preview);
    const baseline = await findBaBaseline(project, runs, undefined, workflow.qa?.targetBuild);
    const inputs = baseline?.content === content ? Object.keys(baseline.artifacts) : [];
    const warnings = taskWarnings(workflow, new Set(stages.map((stage) => stage.role)), inputs,
      new Set(stages.map((stage) => stage.id)));
    if (warnings.size) {
      const [id, reason] = warnings.entries().next().value!;
      throw new WorkspaceError(`${TASKS.find((task) => task.id === id)?.taskName} · ${reason}`, 409);
    }
    // A QA-only launch has no other task to run. If every in-scope QA task lacks its parent output or a
    // valid substitute (cases for another build were already filtered out of `inputs`), nothing can run.
    if (!selected.length && qa) {
      const roles = new Set(stages.map((stage) => stage.role));
      const blocked = taskWarnings(workflow, roles, inputs);
      const scoped = QA_TASKS.filter((task) => !workflow.disabled.includes(task.id) && qaInScope(task.id, true, hasDev, workflow.qa));
      if (scoped.length && scoped.every((task) => blocked.has(task.id))) {
        const task = scoped[0];
        throw new WorkspaceError(`${task.taskName} · ${blocked.get(task.id)}`, 409);
      }
    }
    const { version } = await versionedRequirement(project, current, baseline);
    const previous = baseline && baselineVersion(project.id, baseline);
    if (version === undefined) throw new WorkspaceError("บันทึกเวอร์ชัน requirement ไม่สำเร็จ", 500);
    if (!selected.some(stage => stage.id === "ba") && selected.some(stage => stage.dependsOn.includes("ba")) &&
        !approvalPolicy({ baRequested: false, revision: version, external: {
          content: baseline?.artifacts["requirements.json"] ?? "",
          approved: !!baseline?.approved && baseline.content === content, revision: baseline?.version ?? 0,
        } })) {
      throw new WorkspaceError("Missing approved external artifact for this revision", 409);
    }
    if (workflow.qa?.approved && workflow.qa.requirementVersion !== version) {
      throw new WorkspaceError("Approved artifacts ต้องตรงกับ Requirement เวอร์ชันล่าสุด", 409);
    }
    return {
      projectId: project.id,
      version,
      content,
      workflow,
      before: baseline && previous ? {
        approved: baseline.approved, version: previous, content: baseline.content, report: baseline.report, artifacts: baseline.artifacts,
        baHandoff: baseline.content === content ? baseline.baHandoff : undefined,
      } : undefined,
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
    "--agents", [...new Set(stages.map((stage) => stage.role))].join(","),
  ];
  if (!qa && stages.every((stage) => stage.id === "ba" || stage.parallelGroup === "planning")) {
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
