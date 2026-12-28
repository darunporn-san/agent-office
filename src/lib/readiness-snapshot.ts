import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROLE_KEYS, ROLE_LABELS, type Handoff } from "../../orchestrator/types";
import { workflowStagesFor } from "../../orchestrator/workflow-engine";
import { resolveQaData } from "../../orchestrator/qa-tasks";
import { approvalDecisionOf, approvalPolicy } from "@/data/execution-policy";
import { parseObject } from "../../orchestrator/role-context";
import { dependencyRegistry } from "@/data/dependency-registry";
import { unitEvidenceName, unitEvidenceProblem, type UnitScope } from "@/data/unit-evidence";
import { unitSourceHash } from "../../orchestrator/unit-test-runner";
import { evaluateReadiness, type ReadinessSnapshot, type ArtifactEvidence } from "@/data/readiness";
import { taskDetails, type ReadinessResponse, type TaskReadiness } from "@/data/readiness-response";
import { REQUIREMENT_RUN_SNAPSHOT, type ProjectInfo, type RequirementRunSnapshot } from "@/data/projects";
import { activeOf } from "@/data/run";
import { qaById } from "@/data/qa";
import { taskWarnings, type WorkflowConfig } from "@/data/workflow";
import { getProject, getTeamConfig, hasValidTeamConfig } from "./projects-repo";
import { getWorkflow } from "./project-workflow";
import { listRuns } from "./project-runs";
import { findBaBaseline, getRequirementVersion, versionedRequirement, withRequirementLock } from "./requirement-versions";
import { readRequirement, validateRequirementContent } from "./workspace";
import { activeLaunchId, activeManualRunId } from "./start-project-run";
import { approvalFile, stateFile } from "./runner";
import { getDb } from "./db";

type Run = Awaited<ReturnType<typeof listRuns>>[number];
const stages = workflowStagesFor(ROLE_KEYS, true);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function readEvidence(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

async function readJson<T>(file: string, observe: typeof readEvidence): Promise<T | undefined> {
  try {
    const raw = await observe(file);
    return raw === undefined ? undefined : JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return;
    throw error;
  }
}

function stateName(id: string, stage: string) {
  return qaById.has(id) ? id : stages.find(item => item.id === stage)?.stateStage ?? stage;
}

function matches(name: string, stage: string) {
  return name === stage || name.startsWith(stage + "-retry-");
}

async function runEvidence(project: ProjectInfo, run: Run, snapshot: ReadinessSnapshot, observe: typeof readEvidence) {
  const state = run.state;
  if (!state) return;
  const office = path.dirname(stateFile(run.runId));
  const source = await readJson<RequirementRunSnapshot>(path.join(office, REQUIREMENT_RUN_SNAPSHOT), observe);
  if (source?.projectId && source.projectId !== project.id) throw new Error("Project mismatch");
  const current = !!source && source.content === snapshot.requirement && source.version === snapshot.requirementVersion;
  const approval = await readJson<{ decision: string }>(approvalFile(run.runId), observe);
  const meta = await readJson<{ requirementVersion: string; requirementHash: string }>(path.join(office, "requirement-meta.json"), observe);
  const validMeta = meta ? (meta.requirementVersion === source?.version + ".0.0" &&
    meta.requirementHash === hash(JSON.stringify(source?.content))) :
    await observe(path.join(office, "requirement-meta.json")) === undefined;
  const approvedStage = state.stages.some(item => item.name === "01-approval" && item.status === "completed");
  if (current) {
    snapshot.approvalDecision = !validMeta || (!approval && await observe(approvalFile(run.runId)) !== undefined)
      ? "invalid" : approval ? approvalDecisionOf(approval) === "approve" || approvalDecisionOf(approval) === "reject"
      ? approvalDecisionOf(approval) : "invalid" : state.awaitingApproval ? "pending" : approvedStage ? "approve" : undefined;
  }
  const execution = snapshot.execution!;
  const artifacts = snapshot.artifacts!;
  const handoffs = new Map<string, Handoff | undefined>();
  for (const [id, rule] of dependencyRegistry.rules) {
    const { task } = rule;
    const name = stateName(id, task.stage);
    if ((source?.workflow ?? state.workflow)?.disabled.includes(id)) {
      execution[id] = "skipped";
      continue;
    }
    const record = state.stages.findLast(item => matches(item.name, name));
    if (record) {
      snapshot.stageExecution![task.stage] = record.status;
      execution[id] = record.status;
    }
    if (run.active && activeOf(state).some(item => matches(item.name, name))) {
      snapshot.stageExecution![task.stage] = "running";
      execution[id] = "running";
    }
    if (!validMeta || !source || !Number.isSafeInteger(source.version) ||
        (record?.status !== "completed" && !(qaById.has(id) && record?.status === "failed"))) continue;
    const label = ROLE_LABELS[task.agentId].toLowerCase().replace(/[^a-z0-9]/g, "");
    const key = qaById.has(id) ? id : task.stage + "-" + label;
    if (!handoffs.has(key)) {
      handoffs.set(key, await readJson<Handoff>(path.join(office, "handoffs", key + ".json"), observe));
    }
    const handoff = handoffs.get(key);
    if (!handoff || handoff.runId !== run.runId || handoff.agent !== task.agentId ||
        handoff.projectId !== project.id || handoff.requirementVersion !== source.version + ".0.0" ||
        handoff.taskId !== key ||
        (handoff.status !== "completed" && !(qaById.has(id) && handoff.status === "changes_required")) ||
        !Array.isArray(handoff.artifacts)) {
      handoffs.delete(key);
      continue;
    }
    if (record?.status !== "completed" || handoff.status !== "completed") continue;
    for (const item of handoff.artifacts) {
      if (typeof item.path !== "string" || typeof item.content !== "string") continue;
      const file = path.basename(item.path);
      const evidence: ArtifactEvidence = {
        content: item.content, producer: id, requirementVersion: source.version, freshness: current ? "FRESH" : "STALE",
      };
      const saved = await observe(path.join(office, "artifacts", file));
      if (saved !== undefined && saved !== item.content) {
        evidence.freshness = "STALE";
        handoffs.delete(key);
      }
      if (task.outputArtifacts.includes(file) && !artifacts[file]) artifacts[file] = evidence;
      const result = parseObject(item.content);
      if (file === task.agentId + "-result.json" || file === "review-report.json") {
        if (typeof result?.targetBuild === "string") evidence.targetBuild = result.targetBuild;
        for (const key of rule.evidence) {
          if (key === "backend-unit" || key === "frontend-unit") continue; // evidence comes from the test runner only
          const flag = key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
          if (result?.[flag] === true) artifacts[key] = evidence;
        }
      }
    }
    if ((id === "backend-unit" || id === "frontend-unit") && handoffs.get(key)) {
      const scope = task.agentId as UnitScope;
      const text = await observe(path.join(office, "artifacts", unitEvidenceName(scope)));
      if (text !== undefined) {
        const parsed = (() => { try { return JSON.parse(text) as { artifactRef?: string; artifactHash?: string }; } catch { return undefined; } })();
        const log = typeof parsed?.artifactRef === "string" ? await observe(path.join(office, "..", parsed.artifactRef)) : undefined;
        const intact = log !== undefined && hash(log) === parsed?.artifactHash;
        const problem = unitEvidenceProblem(text, {
          projectId: project.id, runId: run.runId, requirementVersion: source.version + ".0.0", scope, sourceHash: unitSourceHash(handoffs.get(key)!),
        });
        artifacts[id] = { content: text, producer: id, requirementVersion: source.version, freshness: current && intact && !problem ? "FRESH" : "STALE" };
      }
    }
  }
  if (current) {
    const approved = approvalPolicy({
      baRequested: !!snapshot.enabled.ba && ["analysis", "criteria"].some(id => !snapshot.workflow.disabled.includes(id)),
      revision: snapshot.requirementVersion, decision: snapshot.approvalDecision, qa: snapshot.workflow.qa,
    });
    const resolved = resolveQaData(snapshot.workflow.qa,
      Object.fromEntries([...handoffs].filter((entry): entry is [string, Handoff] => !!entry[1])),
      {}, approved, { projectId: project.id, runId: run.runId, requirementVersion: source.version + ".0.0", requirementHash: hash(JSON.stringify(source.content)) });
    snapshot.qaInputs = resolved.data;
    snapshot.buildEvidence = resolved.buildEvidence;
  }
}

function summarize(snapshot: ReadinessSnapshot, projectId: string, activeRun: string | null,
  errors: ReadinessResponse["blockingReasons"], admissionWarnings: Map<string, string>) {
  const { results, stages: units, issues } = evaluateReadiness(snapshot);
  const taskReadiness: ReadinessResponse["taskReadiness"] = {};
  for (const [id, result] of results) {
    const { status, execution, stageExecution, ...rest } = result;
    const task = dependencyRegistry.rules.get(id)!.task;
    const stale = stageExecution === "completed" && task.outputArtifacts.some(name => snapshot.artifacts?.[name]?.freshness === "STALE");
    taskReadiness[id] = {
      ...rest, agentId: task.agentId, readinessStatus: status,
      stageExecutionStatus: stageExecution ? stageExecution.toUpperCase() as TaskReadiness["stageExecutionStatus"] : null,
      executionStatus: execution ? execution.toUpperCase() as TaskReadiness["executionStatus"] : null,
      freshness: stale ? "STALE" : result.freshness,
    };
  }
  const agentReadiness: ReadinessResponse["agentReadiness"] = {};
  for (const agentId of ROLE_KEYS) {
    const tasks = Object.values(taskReadiness).filter(task => task.agentId === agentId);
    const enabled = !!snapshot.enabled[agentId];
    const readyTaskCount = tasks.filter(task => task.canRun).length;
    const blockedTaskCount = tasks.filter(task => task.readinessStatus === "BLOCKED").length;
    const completedTaskCount = tasks.filter(task => task.executionStatus === "COMPLETED").length;
    const failedTaskCount = tasks.filter(task => task.executionStatus === "FAILED").length;
    const executionStatus = (["RUNNING", "QUEUED", "FAILED", "COMPLETED", "SKIPPED"] as const)
      .find(status => tasks.some(task => task.stageExecutionStatus === status)) ?? null;
    const visible = tasks.filter(task => task.readinessStatus !== "DISABLED");
    agentReadiness[agentId] = {
      agentId, enabled, readyTaskCount, blockedTaskCount, completedTaskCount, failedTaskCount, executionStatus,
      readinessStatus: !enabled || !visible.length ? "DISABLED" : readyTaskCount ? "READY" : "BLOCKED",
      blockingReasons: visible.flatMap(task => task.blockingReasons),
      details: visible.map(task => task.taskId + " · " + taskDetails(task)).join("\n\n"),
    };
  }
  const executionUnits = Array.from(units, ([stage, unit]) => ({
    stage, ...unit,
    dispatchReasons: unit.dispatchBlockers.map(parent => {
      if (parent === "executionLock") return { code: "EXECUTION_LOCK", message: "Wait for the active QA execution" };
      if (parent === "planningLimit") return { code: "QA_PLANNING_LIMIT", message: "Wait for a QA planning slot" };
      if (parent === "activeExecution") return { code: "ACTIVE_EXECUTION", message: "Wait for the current execution" };
      return { code: "STAGE_BARRIER", message: "Wait for parent stage " + parent };
    }),
  }));
  const blockingReasons = [...errors];
  if (activeRun) blockingReasons.push({ code: "ACTIVE_EXECUTION", message: "กำลังดำเนินงานในรอบปัจจุบัน" });
  if (issues.some(issue => issue.code === "INVALID_TEAM")) {
    blockingReasons.push({ code: "INVALID_TEAM", message: "ตรวจสอบ Configure Team และงานที่เปิดใช้งาน" });
  }
  for (const id of admissionWarnings.keys()) {
    const task = taskReadiness[id];
    blockingReasons.push(...task.blockingReasons.filter(reason => reason.code === "MISSING_PRODUCER"));
    if (!task.blockingReasons.some(reason => reason.code === "MISSING_PRODUCER")) {
      blockingReasons.push({ code: "MISSING_DEPENDENCY", message: "ตรวจสอบ Dependency ของ " + id });
    }
  }
  const hasUnit = executionUnits.some(unit => unit.canRun);
  if (!hasUnit && !blockingReasons.length) {
    const first = Object.values(taskReadiness).find(task => task.readinessStatus === "BLOCKED");
    blockingReasons.push(...(first?.blockingReasons ?? [{ code: "INVALID_TEAM", message: "ไม่มีงานที่พร้อมเริ่ม" }]));
  }
  const suggestedActions = Array.from(new Set(blockingReasons.map(reason => {
    if (reason.code === "MISSING_INPUT" || reason.code === "INVALID_REQUIREMENT") return "Add Requirement";
    if (reason.code === "INVALID_TEAM") return "Open Team Configuration";
    if (reason.code === "APPROVAL_REQUIRED" || reason.code === "APPROVAL_REJECTED") return "View Approval";
    if (reason.code === "MISSING_PRODUCER") return "Review Dependency and Agent Configuration";
    if (reason.code === "MISSING_ARTIFACT" || reason.code === "INVALID_ARTIFACT") return "View Required Artifact";
    if (reason.code === "STALE_ARTIFACT") return "ตรวจสอบผลลัพธ์ที่ต้องประมวลผลใหม่";
    if (reason.code === "ACTIVE_EXECUTION") return "Follow Run";
    return "Review Workflow Configuration";
  })));
  const response = {
    projectId, configVersion: snapshot.workflow.configVersion, requirementVersion: snapshot.requirementVersion || null,
    activeRun, canStartRun: !blockingReasons.length && hasUnit, blockingReasons, suggestedActions,
    buildEvidence: snapshot.buildEvidence,
    agentReadiness, taskReadiness, executionUnits,
  };
  return { ...response, snapshotId: hash(JSON.stringify([response, hash(snapshot.requirement ?? ""), snapshot.artifacts])) };
}

export async function readinessSnapshot(project: ProjectInfo, read: typeof readEvidence = readEvidence): Promise<ReadinessResponse> {
  return withRequirementLock(project.id, async () => {
    const observed = new Map<string, string | undefined>();
    const observe: typeof readEvidence = async file => {
      if (!observed.has(file)) observed.set(file, await read(file));
      return observed.get(file);
    };
    const team = getTeamConfig(project.id);
    if (!team) throw new Error("Project unavailable");
    const workflow: WorkflowConfig = getWorkflow(project.id);
    const runs = await listRuns(project);
    const activeRun = activeLaunchId(project.id) ?? activeManualRunId(runs) ?? null;
    if (!path.isAbsolute(project.path)) throw new Error("Invalid project path");
    const current = await readRequirement(project.path);
    const errors: ReadinessResponse["blockingReasons"] = [];
    if (!hasValidTeamConfig(project.id)) {
      errors.push({ code: "INVALID_TEAM", message: "ตรวจสอบ Configure Team" });
    }
    let requirement: string | undefined;
    try {
      requirement = validateRequirementContent(current.preview);
    } catch {
      errors.push({
        code: current.preview.trim() ? "INVALID_REQUIREMENT" : "MISSING_INPUT",
        message: !current.exists ? "Missing Requirement" : current.preview.trim() ? "Invalid Requirement" : "Requirement is empty",
      });
    }
    const baseline = requirement ? await findBaBaseline(project, runs, async file => {
      const raw = await observe(file);
      if (raw === undefined) throw Object.assign(new Error("Missing evidence"), { code: "ENOENT" });
      return raw;
    }, workflow.qa?.targetBuild) : null;
    const version = requirement ? (await versionedRequirement(project, current, baseline)).version : undefined;
    const snapshot: ReadinessSnapshot = {
      enabled: team.enabled, workflow, requirement, requirementVersion: version ?? 0, execution: {}, stageExecution: {}, artifacts: {},
    };
    const selected = workflowStagesFor(ROLE_KEYS.filter(role => team.enabled[role]), true);
    const run = activeRun ? runs.find(item => item.runId === activeRun) : runs[0];
    if (run) await runEvidence(project, run, snapshot, observe);
    if (baseline?.approved && baseline.content === requirement && baseline.version === version &&
        baseline.artifacts["requirements.json"] && !snapshot.enabled.ba &&
        (!snapshot.artifacts!["requirements.json"] ||
          snapshot.artifacts!["requirements.json"].content === baseline.artifacts["requirements.json"])) {
      snapshot.artifacts!["requirements.json"] = {
        approved: true, content: baseline.artifacts["requirements.json"], requirementVersion: version!,
      };
    }
    const baRequested = selected.some(stage => stage.id === "ba");
    if (!baRequested && selected.some(stage => stage.dependsOn.includes("ba")) &&
        !approvalPolicy({ baRequested, revision: version ?? 0, decision: snapshot.approvalDecision, external: {
          content: baseline?.artifacts["requirements.json"] ?? "", revision: baseline?.version ?? 0,
          approved: !!baseline?.approved && baseline.content === requirement,
        } })) {
      errors.push({ code: snapshot.approvalDecision === "reject" ? "APPROVAL_REJECTED" : "APPROVAL_REQUIRED",
        message: "Approved BA evidence is required for this revision" });
    }
    // A launch reservation alone does not identify any queued task.
    if (workflow.qa?.approved && workflow.qa.requirementVersion !== version) {
      errors.push({ code: "STALE_ARTIFACT", message: "Approved inputs ไม่ตรงกับ Requirement เวอร์ชันล่าสุด" });
    }
    const inputs = baseline && baseline.content === requirement && baseline.version === version ? Object.keys(baseline.artifacts) : [];
    const warnings = taskWarnings(workflow, new Set(selected.map(stage => stage.role)), inputs,
      new Set(selected.map(stage => stage.id)));
    for (const [file, raw] of observed) {
      if (raw !== await read(file)) throw new Error("Snapshot changed");
    }
    const latest = await readRequirement(project.path);
    const latestRuns = await listRuns(project);
    const latestProject = getProject(project.id);
    if (latest.preview !== current.preview || latest.exists !== current.exists ||
        JSON.stringify(latestProject) !== JSON.stringify(project) ||
        JSON.stringify(getWorkflow(project.id)) !== JSON.stringify(workflow) ||
        JSON.stringify(getTeamConfig(project.id)?.enabled) !== JSON.stringify(team.enabled)) {
      throw new Error("Snapshot changed");
    }
    if (JSON.stringify(latestRuns) !== JSON.stringify(runs)) throw new Error("Snapshot changed");
    if (version && getRequirementVersion(project.id, version)?.content !== current.preview) throw new Error("Snapshot changed");
    if ((activeLaunchId(project.id) ?? activeManualRunId(latestRuns) ?? null) !== activeRun) {
      throw new Error("Snapshot changed");
    }
    return summarize(snapshot, project.id, activeRun, errors, warnings);
  });
}
