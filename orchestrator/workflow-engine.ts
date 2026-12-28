import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { CHATGPT_SOL, SOL_MODEL, reasoningEffort } from "../src/config/agents.ts";
import type { RequirementRunSnapshot } from "../src/data/projects.ts";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN, renderRequirementsMarkdown } from "../src/lib/requirements-markdown.ts";
import {
  beginStage,
  doneStage,
  errorRun,
  finishRun,
  initState,
  waitForApproval,
} from "./agent-state-client.ts";
import { isExecutableInPhase, isRoleEnabled, loadRoles } from "./config.ts";
import { buildContext, composePrompt } from "./context-builder.ts";
import { runChatGptAgent } from "./chatgpt-ba-runner.ts";
import { parseBaHandoff } from "./ba-handoff.ts";
import { runOpenAiBa } from "./openai-ba-runner.ts";
import {
  artifactsDir,
  assertInsideRunsRoot,
  contextDir,
  handoffsDir,
  officeDir,
  SCHEMA_FILE,
  resolveRunDir,
} from "./paths.ts";
import { publishProjectOutputs } from "./project-output.ts";
import { budgetWarnings, readExecutions, recordExecution, summarizeUsage } from "./token-monitor.ts";
import type { Handoff, RoleKey, StageRecord, WorkflowOptions } from "./types.ts";
import { ROLE_LABELS } from "./types.ts";
import { affectedRoles, parseObject } from "./role-context.ts";
import { QA_TASKS, qaById, qaInScope, buildInputs } from "../src/data/qa.ts";
import { aggregateQa, qaInputs, qaPath, storeQaArtifact, type Inputs, type QaTask } from "./qa-tasks.ts";
import { approvalPolicy, approvedExternalArtifact, QA_PLANNING_LIMIT, stageBarrier, validApprovedRequirements } from "../src/data/execution-policy.ts";
import { TASKS, taskWarnings, validWorkflow } from "../src/data/workflow.ts";
import { UNIT_SCOPES, unitEvidenceProblem, type UnitEvidence, type UnitScope } from "../src/data/unit-evidence.ts";
import { runUnitTests, unitSourceHash, type ExecFn } from "./unit-test-runner.ts";

export interface Logger {
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

export interface WorkflowResult {
  runId: string;
  runDir: string;
  status: "completed" | "failed" | "blocked" | "awaiting_approval";
  stages: Record<string, StageRecord>;
  handoffs: Record<string, Handoff>;
  publishedFiles?: string[];
  usage: {
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCostUsd: number | null;
    executions: number;
  } | null;
  message: string;
}

interface StageDefinition {
  id: string;
  stateStage: string;
  role: RoleKey;
  dependsOn: string[];
  parallelGroup?: string;
  optional?: boolean;
}

const STAGES: StageDefinition[] = [
  { id: "ba", stateStage: "01-ba", role: "ba", dependsOn: [] },
  { id: "test-plan", stateStage: "01-test-plan", role: "tester", dependsOn: ["ba"], parallelGroup: "planning", optional: true },
  { id: "ux-ui", stateStage: "01-ux-ui", role: "ux-ui", dependsOn: ["ba"], parallelGroup: "planning", optional: true },
  { id: "sa", stateStage: "02-sa", role: "sa", dependsOn: ["ba"], parallelGroup: "planning" },
  { id: "devops", stateStage: "03-devops", role: "devops", dependsOn: ["sa"], optional: true },
  {
    id: "backend",
    stateStage: "03-backend",
    role: "backend",
    dependsOn: ["sa"],
    parallelGroup: "development",
  },
  {
    id: "frontend",
    stateStage: "04-frontend",
    role: "frontend",
    dependsOn: ["sa", "ux-ui"],
    parallelGroup: "development",
  },
  {
    id: "test-cases",
    stateStage: "04-test-cases",
    role: "tester",
    dependsOn: ["test-plan", "sa", "ux-ui"],
    parallelGroup: "development",
    optional: true,
  },
  {
    id: "review",
    stateStage: "05-review",
    role: "reviewer",
    dependsOn: ["backend", "frontend"],
    optional: true,
  },
  {
    id: "test",
    stateStage: "06-test",
    role: "tester",
    dependsOn: ["test-cases", "backend", "frontend", "review"],
    optional: true,
  },
  { id: "regression", stateStage: "07-regression", role: "tester", dependsOn: ["test"], optional: true },
  { id: "report", stateStage: "08-report", role: "tester", dependsOn: ["test"], optional: true },
];

export function workflowStagesFor(roles: readonly RoleKey[], projectTeam = false) {
  const available = STAGES.filter((stage) => roles.includes(stage.role) && (projectTeam || isExecutableInPhase(stage.role, stage.id)));
  if (available.some((stage) => stage.parallelGroup === "development" && stage.role !== "tester")) return available;
  return available.filter((stage) => stage.id === "ba" || stage.parallelGroup === "planning" || stage.id === "devops");
}

function requirementIdFromPath(filePath: string): string {
  return path.basename(filePath).replace(/\.md$/i, "").replace(/[^a-zA-Z0-9-]/g, "-");
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2), "utf8");
}

async function writeHandoffArtifacts(runDir: string, handoff: Handoff): Promise<string[]> {
  const written: string[] = [];
  for (const artifact of handoff.artifacts) {
    if (artifact.content === undefined) continue;
    const target = path.resolve(runDir, artifact.path);
    assertInsideRunsRoot(target);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, artifact.content, "utf8");
    written.push(artifact.path);
  }
  return written;
}

async function writeBaMarkdown(runDir: string, handoff: Handoff, reused = false): Promise<string[]> {
  if (handoff.agent !== "ba" || handoff.status !== "completed") return [];
  const findArtifact = (filename: string) => handoff.artifacts.find((artifact) =>
    artifact.name === filename || path.posix.basename(artifact.path.replace(/\\/g, "/")) === filename,
  );
  const document = findArtifact(BA_REQUIREMENTS_MARKDOWN)?.content;
  const source = findArtifact(BA_REQUIREMENTS_JSON);
  const markdown = document?.trim() ? document
    : source?.content === undefined ? null : renderRequirementsMarkdown(source.content);
  if (!markdown) return [];

  const output = path.join(artifactsDir(runDir), BA_REQUIREMENTS_MARKDOWN);
  assertInsideRunsRoot(output);
  await mkdir(path.dirname(output), { recursive: true });
  try {
    await writeFile(output, markdown, { encoding: "utf8", flag: reused ? "wx" : "w" });
  } catch (error) {
    if (!reused || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return [path.relative(runDir, output).split(path.sep).join("/")];
}

async function stateHasStage(runDir: string, stageName: string): Promise<boolean> {
  try {
    const state = JSON.parse(await readFile(path.join(officeDir(runDir), "state.json"), "utf8")) as {
      stages?: Array<{ name: string }>;
    };
    return (state.stages ?? []).some((stage) => stage.name === stageName);
  } catch {
    return false;
  }
}

/**
 * Reuse เฉพาะเมื่อ handoff + artifact เดิมยังอยู่ และ input hash ตรงกับรอบก่อน
 * ไม่มี LLM call และไม่เขียน state ซ้ำ
 */
async function loadReusableHandoff(
  runDir: string,
  taskId: string,
  inputHash: string,
): Promise<Handoff | null> {
  const handoffFile = path.join(handoffsDir(runDir), `${taskId}.json`);
  const hashFile = path.join(contextDir(runDir), `${taskId}.input-hash`);
  try {
    const [handoffRaw, savedHash] = await Promise.all([
      readFile(handoffFile, "utf8"),
      readFile(hashFile, "utf8"),
    ]);
    if (savedHash.trim() !== inputHash) return null;
    const handoff = JSON.parse(handoffRaw) as Handoff;
    if (handoff.status !== "completed" || handoff.taskId !== taskId ||
        handoff.runId !== path.basename(runDir)) return null;
    for (const artifact of handoff.artifacts) {
      const target = path.resolve(runDir, artifact.path);
      assertInsideRunsRoot(target);
      if (!existsSync(target)) return null;
      const saved = await readFile(target, "utf8");
      if (artifact.content !== undefined && artifact.content !== saved) return null;
      artifact.content = saved;
    }
    return handoff;
  } catch {
    return null;
  }
}

export type RunnerFn = (
  request: Parameters<typeof runChatGptAgent>[0],
  options?: Parameters<typeof runChatGptAgent>[1],
) => ReturnType<typeof runChatGptAgent>;

export async function runWorkflow(
  options: WorkflowOptions,
  logger: Logger,
  signal?: AbortSignal,
  runner?: RunnerFn,
  unitExec?: ExecFn,
): Promise<WorkflowResult> {
  const runDir = resolveRunDir(options.runId);
  assertInsideRunsRoot(runDir);
  const { profiles, team } = await loadRoles();
  const snapshot = options.requirementSnapshotPath
    ? JSON.parse(await readFile(options.requirementSnapshotPath, "utf8")) as RequirementRunSnapshot
    : undefined;
  const requirement = snapshot?.content ?? await readFile(path.resolve(options.requirementPath), "utf8");
  const requirementId = requirementIdFromPath(options.requirementPath);
  const requirementVersion = snapshot ? `${snapshot.version}.0.0` : options.requirementVersion ?? "1.0.0";
  const requirementHash = hash(requirement);
  const previousRequirements = snapshot?.before?.report ?? (options.previousRequirementsPath
    ? await readFile(path.resolve(options.previousRequirementsPath), "utf8")
    : undefined);
  const stages: Record<string, StageRecord> = {};
  const handoffs: Record<string, Handoff> = {};
  const requestedRoles = new Set(options.roles);
  let impact: Set<RoleKey> | undefined;
  const previousArtifacts = snapshot?.before?.artifacts;
  const projectTeam = !!snapshot?.projectId;
  const enabled = (role: RoleKey) => projectTeam || isRoleEnabled(team, role);
  const selected = workflowStagesFor(options.roles.filter(enabled), projectTeam);
  const workflow = snapshot?.workflow;
  if (workflow && !validWorkflow(workflow)) throw new Error("Invalid workflow configuration");
  const disabled = new Set(workflow?.disabled);
  const qaEnabled = workflow && requestedRoles.has("tester") && enabled("tester") &&
    (projectTeam || isExecutableInPhase("tester", "test-plan"));
  const hasDev = selected.some(stage => stage.role === "backend" || stage.role === "frontend");
  const qaTasks = qaEnabled ? QA_TASKS.filter(task => !disabled.has(task.id) &&
    qaInScope(task.id, projectTeam || isExecutableInPhase("tester"), hasDev, workflow.qa)) : [];
  if (workflow?.qa?.approved && workflow.qa.requirementVersion !== snapshot?.version) throw Error("Invalid approved artifact version");
  const stageTasks = (stage: StageDefinition) => TASKS.filter((task) => task.stage === stage.id);
  const isRequested = (stage: StageDefinition) => (workflow || !["report", "devops"].includes(stage.id)) &&
    selected.some((item) => item.id === stage.id) &&
    (!workflow || stageTasks(stage).some((task) => !disabled.has(task.id)));
  const reusable = snapshot?.before?.content === requirement && snapshot?.version === snapshot?.before?.version
    ? previousArtifacts : undefined;
  const revision = Number(requirementVersion.split(".")[0]);
  const externalInputs: Record<string, string> = {};
  if (!isRequested(STAGES[0])) {
    for (const item of team.externalArtifacts.ba ?? []) {
      const approval = item.approval;
      if (item.name !== "requirements.json" || item.path !== ".agent-office/artifacts/requirements.json" ||
          !approval) continue;
      const file = await readFile(path.join(artifactsDir(runDir), item.name), "utf8").catch(() => undefined);
      if (file && approvedExternalArtifact(approval, requirementVersion, requirementHash, hash(file), file)) {
        externalInputs[item.name] = file;
      }
    }
  }
  const externalContent = externalInputs["requirements.json"] ?? reusable?.["requirements.json"];
  const approved = () => approvalPolicy({
    revision, baRequested: isRequested(STAGES[0]),
    decision: stages.approval?.status === "completed" ? "approve" : stages.approval?.status === "blocked" ? "reject" : undefined,
    external: externalContent && !isRequested(STAGES[0]) ? { content: externalContent, revision,
      approved: !!externalInputs["requirements.json"] || snapshot?.before?.approved === true } : undefined,
    qa: workflow?.qa,
  });
  const warnings = workflow && taskWarnings(workflow, new Set(selected.map((stage) => stage.role)),
    Object.keys({ ...reusable, ...externalInputs }), new Set(selected.map((stage) => stage.id)));

  await mkdir(officeDir(runDir), { recursive: true });
  if (!existsSync(path.join(officeDir(runDir), "state.json"))) {
    await initState(runDir, path.resolve(options.requirementPath));
  }
  await writeJson(path.join(officeDir(runDir), "requirement-meta.json"), {
    requirementId,
    requirementVersion,
    previousRequirementVersion: snapshot?.before?.version,
    requirementHash,
    requirementPath: path.resolve(options.requirementPath),
    updatedAt: new Date().toISOString(),
  });

  const stageById = new Map(STAGES.map((stage) => [stage.id, stage]));
  const dependenciesMet = (stage: StageDefinition): { ok: boolean; reason?: string } => {
    for (const dependency of stage.dependsOn) {
      const upstream = stageById.get(dependency)!;
      if (dependency === "ba" && !isRequested(upstream)) {
        if (!externalContent || !approved()) return { ok: false, reason: "Missing approved external artifact for this revision" };
        continue;
      }
      if (dependency === "review" && !isRequested(upstream)) continue;
      if (workflow && !isRequested(upstream) && stageTasks(stage).every((task) => !warnings?.has(task.id))) continue;
      if (!isRequested(upstream) && (dependency === "ux-ui" || dependency === "frontend" || dependency === "backend")) continue;
      const record = stages[dependency];
      if (!record) return { ok: false, reason: `dependency ${dependency} ยังไม่ทำงาน` };
      if (record.status === "skipped") {
        if (impact && !impact.has(upstream.role)) {
          if (dependency === "sa" && (!previousArtifacts?.["architecture.json"] || !previousArtifacts["implementation-plan.json"])) {
            return { ok: false, reason: "ไม่พบ Technical Design และแผนงานจากรอบก่อนสำหรับงานที่ได้รับผลกระทบ" };
          }
          continue;
        }
        const external = upstream.role === "ba" && !!externalContent && approved();
        if (!external) {
          return {
            ok: false,
            reason: `${dependency} ถูก skip และไม่มี external artifact รองรับ`,
          };
        }
        continue;
      }
      if (stageBarrier(isRequested(upstream), record.status, false)) {
        return { ok: false, reason: `${dependency} สถานะ ${record.status}` };
      }
      // A completed stage is not evidence. Downstream work needs the BA output to carry
      // acceptance criteria, the same check readiness applies to the "criteria" task.
      // Same policy for Web, project workflow and legacy CLI runs. The handoff must come from BA
      // for this revision; missing, stale or wrong-producer output is UNVERIFIED.
      if (dependency === "ba" && isRequested(upstream)) {
        const baHandoff = handoffs["ba-ba"];
        const output = baHandoff?.artifacts.find((item) => path.basename(item.path) === BA_REQUIREMENTS_JSON);
        if (baHandoff?.agent !== "ba" || baHandoff.requirementVersion !== requirementVersion ||
            !output?.content || !validApprovedRequirements(output.content)) {
          return { ok: false, reason: "Acceptance Criteria ยังไม่ได้รับการยืนยัน (UNVERIFIED)" };
        }
      }
    }
    return { ok: true };
  };

  // Phase 2.4: unit test evidence comes from a deterministic test run (no LLM). The Reviewer may start
  // as soon as the source exists and runs in parallel with the tests; Review completion and QA that needs
  // a verified build wait for VERIFIED evidence of every in-scope role (see completionGates in the registry).
  const unitRuns = new Map<UnitScope, Promise<UnitEvidence>>();
  const unitIdentity = { projectId: snapshot?.projectId ?? "agent-office", runId: options.runId, requirementVersion };
  const unitScopes = (): UnitScope[] => !workflow ? [] : UNIT_SCOPES.filter(scope =>
    enabled(scope) && isRequested(stageById.get(scope)!) && !disabled.has(`${scope}-unit`));
  const startUnitTests = (scope: UnitScope) => {
    const record = stages[scope];
    const source = record?.status === "completed" ? handoffs[record.taskId] : undefined;
    if (source && !unitRuns.has(scope)) {
      const result = parseObject(source.artifacts.find(item => path.basename(item.path) === `${scope}-result.json`)?.content);
      const sourceHash = unitSourceHash(source);
      unitRuns.set(scope, runUnitTests({
        scope, config: workflow?.unitTests?.[scope], projectDir: options.projectDir, officeDir: officeDir(runDir), identity: unitIdentity,
        exec: unitExec, sourceHash, targetBuild: typeof result?.targetBuild === "string" ? result.targetBuild : workflow?.qa?.targetBuild ?? null,
      }).catch((error): UnitEvidence => ({
        ...unitIdentity, taskId: `${scope}-unit`, scope, command: [], cwd: ".", framework: "", exitCode: null, testCount: 0, passed: 0, failed: 0,
        skipped: 0, artifactRef: "", artifactHash: "", sourceHash, targetBuild: null, status: "BLOCKED",
        reason: error instanceof Error ? error.message : String(error), finishedAt: new Date().toISOString(),
      })));
    }
    return unitRuns.get(scope);
  };
  const unitGate = async (): Promise<string | undefined> => {
    for (const scope of unitScopes()) {
      const record = stages[scope];
      if (record?.status !== "completed") continue;
      const evidence = await startUnitTests(scope);
      const problem = unitEvidenceProblem(evidence && JSON.stringify(evidence), {
        ...unitIdentity, scope, sourceHash: unitSourceHash(handoffs[record.taskId]), targetBuild: workflow?.qa?.targetBuild,
      });
      if (problem) return `${scope}-unit · ${problem}`;
    }
  };
  const unitGatedInputs = ["testable-build", "integrated-build", "integrated-components", "api-ready", "ui-ready"];

  const executeStage = async (stage: StageDefinition, recordKey = stage.id, findings?: Handoff, qaData?: Inputs): Promise<void> => {
    const role = stage.role;
    const profile = profiles[role];
    const label = ROLE_LABELS[role];
    const qaTask = qaData && qaById.get(stage.id);
    const taskId = qaTask ? qaTask.id : `${recordKey}-${label.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const requested = requestedRoles.has(role);
    const phaseBlocked = !projectTeam && !isExecutableInPhase(role, qaTask?.taskCategory === "planning" ? "test-plan" : stage.id);

    if (role !== "ba" && impact && !impact.has(role)) {
      stages[recordKey] = { taskId, status: "skipped", summary: "Impact Analysis ไม่พบผลกระทบต่อบทบาทนี้" };
      return;
    }
    if (!qaTask && stage.optional && !isRequested(stage)) return;
    if (workflow && !isRequested(stage) && selected.some((item) => item.id === stage.id)) {
      stages[recordKey] = { taskId, status: "skipped", summary: "Task off" };
      return;
    }

    if (phaseBlocked || !requested || !enabled(role)) {
      const reason = phaseBlocked
        ? `role ${role} ยังไม่เปิด execute ในขอบเขต Phase 1–2 (BA/SA เท่านั้น)`
        : !requested
          ? `role ${role} ไม่อยู่ใน --agents จึงไม่ execute`
          : `agent ${role} ถูก disabled ใน team.json`;
      stages[recordKey] = { taskId, status: "skipped", summary: reason };
      logger.info(`skip ${stage.id}: ${reason}`);
      return;
    }

    const blockedTask = stageTasks(stage).find((task) => warnings?.has(task.id));
    if (blockedTask) {
      stages[recordKey] = { taskId, status: "blocked", summary: blockedTask.taskName + " · " + warnings?.get(blockedTask.id) };
      return;
    }
    const dep = dependenciesMet(stage);
    if (!dep.ok) {
      stages[recordKey] = { taskId, status: "blocked", summary: dep.reason ?? "dependency ไม่ครบ" };
      logger.warn(`block ${stage.id}: ${dep.reason}`);
      return;
    }

    const modelChoice = role === "ba" ? options.baModel ?? profile.model : profile.model;
    const usesChatGpt = modelChoice === CHATGPT_SOL;
    const model = usesChatGpt ? SOL_MODEL : modelChoice;
    const runAgent = runner ?? (usesChatGpt ? runChatGptAgent : runOpenAiBa);
    const context = await buildContext({
      role,
      runId: options.runId,
      taskId,
      requirementId,
      requirementVersion,
      requirement,
      model,
      runDir,
      previousRequirements,
      previousRequirementInput: snapshot?.before?.content,
      previousRequirementVersion: snapshot?.before ? `${snapshot.before.version}.0.0` : undefined,
      previousArtifacts: workflow ? reusable : impact ? {
        ...(!impact.has("sa") && {
          "architecture.json": previousArtifacts?.["architecture.json"],
          "implementation-plan.json": previousArtifacts?.["implementation-plan.json"],
          "openapi.yaml": previousArtifacts?.["openapi.yaml"],
        }),
        ...(!impact.has("ux-ui") && { "design-spec.json": previousArtifacts?.["design-spec.json"] }),
      } : undefined,
      handoffs,
      findings,
      qaInputs: qaData,
      taskScope: workflow ? {
        enabled: stageTasks(stage).filter((task) => !disabled.has(task.id)).map((task) => task.taskName),
        disabled: stageTasks(stage).filter((task) => disabled.has(task.id)).map((task) => task.taskName),
      } : undefined,
    });
    if (!qaTask && stage.id === "test-plan" && !context.inputs.requirements && !context.inputs.acceptanceCriteria) {
      stages[recordKey] = { taskId, status: "blocked", summary: "ไม่พบ Acceptance Criteria สำหรับเตรียม Test Case" };
      return;
    }
    if (stage.id === "test" && !["backend", "frontend"].some((id) => stages[id]?.status === "completed")) {
      stages[recordKey] = { taskId, status: "blocked", summary: "ยังไม่มี Build จากทีมพัฒนาให้ทดสอบ" };
      return;
    }
    if (stage.id === "test-cases" && !context.inputs.testPlan) {
      stages[recordKey] = { taskId, status: "blocked", summary: "รอ Test Scenario จาก QA" };
      return;
    }
    if (stage.id === "backend" || stage.id === "frontend") {
      const plan = context.inputs.implementationPlan as { tasks: { api?: boolean }[] };
      if (!plan.tasks.length || !context.inputs.architecture) {
        stages[recordKey] = { taskId, status: "blocked", summary: "ไม่พบ Technical Design หรือ Task ที่มอบหมายให้บทบาทนี้" };
        return;
      }
      if (plan.tasks.some((task) => task.api === true) && !context.inputs.openapi) {
        stages[recordKey] = { taskId, status: "blocked", summary: "รอ API Contract จาก SA" };
        return;
      }
    }
    if (!context.inputs.designSpec && (stage.id === "frontend" ||
        (stage.id === "test-cases" && requestedRoles.has("ux-ui") && (projectTeam || isExecutableInPhase("ux-ui"))))) {
      stages[recordKey] = { taskId, status: "blocked", summary: "รอ UI Spec จาก UX/UI" };
      return;
    }
    const inputHash = hash({
      role,
      model: modelChoice,
      effort: usesChatGpt ? reasoningEffort[role] : undefined,
      tasks: workflow ? stageTasks(stage).filter((task) => !disabled.has(task.id)).map((task) => task.id) : undefined,
      requirementVersion,
      inputs: context.inputs,
    });

    if (!qaTask && !options.force && !findings && !["review", "test", "regression"].includes(stage.id)) {
      const reused = await loadReusableHandoff(runDir, taskId, inputHash);
      if (reused) {
        stages[recordKey] = {
          taskId,
          status: "completed",
          summary: `reuse artifact เดิม (ไม่เรียก LLM): ${reused.summary}`,
          handoffPath: path.join(handoffsDir(runDir), `${taskId}.json`),
          artifactPaths: [...new Set([
            ...await writeBaMarkdown(runDir, reused, true),
            ...reused.artifacts.map((artifact) => artifact.path),
          ])],
        };
        handoffs[taskId] = reused;
        logger.info(`reuse ${stage.stateStage}: input ไม่เปลี่ยนและมี artifact เดิม`);
        return;
      }
    }

    logger.info(`start ${stage.stateStage} (${label}) model=${modelChoice}`);
    if (!(await stateHasStage(runDir, stage.stateStage))) {
      await beginStage(runDir, stage.stateStage, label);
    }
    await writeJson(path.join(contextDir(runDir), `${taskId}.json`), context);

    const maxRetry = profile.budget.maxRetry;
    let lastError = "";
    let handoff: Handoff | null = null;
    let result: Awaited<ReturnType<typeof runChatGptAgent>> | null = null;

    const prior = snapshot?.before?.baHandoff;
    if (role === "ba" && projectTeam && !options.force && usesChatGpt && reusable && prior &&
        prior.requirementVersion === requirementVersion && prior.requirementId === requirementId &&
        prior.artifacts?.[0]?.content === reusable[BA_REQUIREMENTS_JSON] &&
        stageTasks(stage).every(task => !disabled.has(task.id))) {
      const schema = JSON.parse(await readFile(SCHEMA_FILE, "utf8"));
      const parsed = parseBaHandoff(JSON.stringify({ ...prior, runId: options.runId }), schema, {
        runId: options.runId, taskId, role, runDir,
      });
      if (parsed.handoff?.status === "completed") {
        handoff = { ...parsed.handoff, summary: `ใช้ผล BA จากรอบ ${prior.runId} · Requirement ตรงกัน` };
      }
    }

    for (let attempt = 0; !handoff && attempt <= maxRetry; attempt += 1) {
      if (signal?.aborted) {
        lastError = "workflow cancelled";
        break;
      }
      const qaFile = qaTask && qaPath(options.runId, qaTask, attempt);
      const workDir = qaFile ? path.join(runDir, path.dirname(qaFile), "workspace") : runDir;
      if (qaFile) await mkdir(path.join(workDir, ".agent-office"), { recursive: true });
      const request = {
        role,
        stage: stage.stateStage,
        runId: options.runId,
        runDir: workDir,
        taskId,
        prompt: qaTask?.id === "test-report" ? "" :
          composePrompt(context, usesChatGpt) + (qaFile ? "\nArtifact path: " + qaFile : ""),
        systemPrompt: qaTask?.id === "test-report" ? "" : context.systemPrompt,
        model,
        tools: qaTask ? (qaTask.taskCategory === "planning" || qaTask.id === "test-report" ? "" : "Read,Bash")
          : ["test-plan", "test-cases", "report", "devops"].includes(stage.id) ? "" : profile.tools.join(","),
        sessionId: qaTask?.id === "test-report" ? "" : crypto.randomUUID(),
        timeoutMs: profile.budget.timeoutMs,
        attempt,
      };

      if (qaTask?.id === "test-report") {
        const now = new Date().toISOString();
        const report = aggregateQa(qaData!, stages, qaTasks.map(task => task.id));
        result = {
          request,
          startedAt: now,
          finishedAt: now,
          exitCode: null,
          status: "completed",
          cli: null,
          handoff: {
            projectId: snapshot?.projectId ?? "agent-office",
            requirementId,
            requirementVersion,
            runId: options.runId,
            taskId,
            agent: "tester",
            status: "completed",
            summary: "Test Report aggregated locally from QA artifacts (no LLM call).",
            artifacts: [{
              name: qaTask.outputArtifacts[0],
              path: qaFile!,
              mediaType: "application/json",
              content: JSON.stringify(report),
            }],
            changedFiles: [],
            acceptanceCriteria: [],
            blockers: [],
            openQuestions: [],
            nextActions: [],
          },
          validationErrors: [],
        };
      } else {
        result = await runAgent(request, { signal });
      }
      if (qaTask?.id !== "test-report") await recordExecution(runDir, result);

      if (result.status === "completed" && result.handoff) {
        if (qaTask) {
          if (result.handoff.status === "completed" || result.handoff.status === "changes_required") {
            try {
              if (qaTask.taskCategory !== "planning" && qaTask.id !== "test-report") {
                const output = parseObject(result.handoff.artifacts[0]?.content);
                const commands = (result.cli?.raw as { commands?: { id: string; exitCode: number }[] } | null)?.commands;
                if (output && ["PASS", "FAIL"].includes(String(output.verdict))) {
                  if (!commands?.length || (output.verdict === "PASS" && commands.some(item => item.exitCode !== 0))) {
                    throw Error("Missing or inconsistent command evidence");
                  }
                  output.evidenceReferences = commands.map(item => item.id);
                  result.handoff.artifacts[0].content = JSON.stringify(output);
                }
              }
              await storeQaArtifact(runDir, result.handoff, attempt, qaData!, snapshot?.projectId ?? "agent-office", workflow?.qa);
            } catch (error) {
              lastError = error instanceof Error ? error.message : String(error);
              continue;
            }
          } else result.handoff.artifacts = [];
          handoff = result.handoff;
          break;
        }
        if (stage.id === "report" && result.handoff.status === "completed" &&
            !parseObject(result.handoff.artifacts.find((item) => item.name === "qa-summary.json")?.content)) {
          lastError = "ไม่พบ qa-summary.json";
          continue;
        }
        if ((stage.id === "test-plan" || stage.id === "test-cases") && result.handoff.status === "completed") {
          const file = `${stage.id}.json`;
          const plan = result.handoff.artifacts.find((item) => item.path === `.agent-office/artifacts/${file}`);
          if (!parseObject(plan?.content) || result.handoff.artifacts.length !== 1 || result.handoff.changedFiles.length) {
            lastError = `ขั้นเตรียมการทดสอบต้องส่ง ${file} เท่านั้น`;
            continue;
          }
        }
        handoff = result.handoff;
        break;
      }
      lastError = [result.error ?? result.status, ...result.validationErrors]
        .filter(Boolean)
        .join("; ");
      logger.warn(`attempt ${attempt + 1}/${maxRetry + 1} failed: ${lastError}`);
      if (result.retryable === false) break;
    }

    if (!handoff) {
      const summary = `ไม่สำเร็จ: ${lastError || "unknown error"}`;
      stages[recordKey] = { taskId, status: "failed", summary };
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, summary, true);
      }
      if (!qaTask) await errorRun(runDir, `${stage.stateStage}: ${summary}`);
      return;
    }

    const report = (name: string) => parseObject(handoff!.artifacts.find((item) => item.name === name)?.content);
    if (stage.id === "review" && handoff.status === "completed" && report("review-report.json")?.testableBuild !== true) {
      handoff = { ...handoff, status: "blocked", summary: "Integration / Review ยังไม่ยืนยันว่า Build พร้อมทดสอบ" };
    }
    if (workflow && stage.id === "review" && handoff.status === "completed") {
      const problem = await unitGate();
      if (problem) handoff = { ...handoff, status: "blocked", summary: "Unit test evidence required: " + problem };
    }
    if (!qaTask && (stage.id === "test" || stage.id === "regression") && ["completed", "changes_required"].includes(handoff.status)) {
      const result = report(stage.id === "test" ? "test-report.json" : "regression-report.json");
      const failed = result?.verdict === "FAIL" || handoff.acceptanceCriteria.some((item) => item.status.toUpperCase() === "FAIL");
      if (failed) {
        handoff = { ...handoff, status: "changes_required" };
      } else if (handoff.status === "completed" && (result?.verdict !== "PASS" ||
          handoff.acceptanceCriteria.some((item) => !["PASS", "PASSED"].includes(item.status.toUpperCase())))) {
        handoff = { ...handoff, status: "blocked", summary: "QA ยังไม่มีผล PASS ครบตามเกณฑ์" };
      }
    }
    const written = qaTask ? handoff.artifacts.map(artifact => artifact.path) : await writeHandoffArtifacts(runDir, handoff);
    const markdown = await writeBaMarkdown(runDir, handoff);
    const handoffFile = path.join(handoffsDir(runDir), `${taskId}.json`);
    await writeJson(handoffFile, handoff);
    await writeFile(path.join(contextDir(runDir), `${taskId}.input-hash`), inputHash, "utf8");
    stages[recordKey] = {
      taskId,
      status:
        handoff.status === "completed"
          ? "completed"
          : handoff.status === "skipped"
            ? "skipped"
            : "blocked",
      summary: handoff.summary,
      handoffPath: handoffFile,
      artifactPaths: [...new Set([...markdown, ...written])],
    };
    handoffs[taskId] = handoff;

    for (const warning of budgetWarnings(
      label,
      result?.cli ?? null,
      profile.budget.inputTarget,
      profile.budget.outputTarget,
    )) {
      logger.warn(warning);
    }

    if (handoff.status === "completed") {
      if ((role === "backend" || role === "frontend") && unitScopes().includes(role)) void startUnitTests(role);
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, handoff.summary);
      }
      logger.info(`done ${stage.stateStage}: ${handoff.summary}`);
    } else if (handoff.status === "changes_required" && (role === "reviewer" || role === "tester")) {
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, handoff.summary, true);
      }
      logger.warn(`${stage.stateStage}: ${handoff.summary}`);
    } else {
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, handoff.summary, true);
      }
      logger.warn(`${stage.stateStage} -> ${handoff.status}: ${handoff.summary}`);
    }
  };

  const executedGroups = new Set<string>();
  const startIndex = options.fromStage
    ? STAGES.findIndex((stage) => stage.id === options.fromStage)
    : 0;
  if (options.fromStage && startIndex < 0) {
    throw new Error(`ไม่รู้จัก stage "${options.fromStage}" (${STAGES.map((stage) => stage.id).join(",")})`);
  }
  const stopAfter = options.stopAfter;
  if (stopAfter && !STAGES.some((stage) => stage.id === stopAfter)) {
    throw new Error(`ไม่รู้จัก stage "${stopAfter}" สำหรับ --stop-after`);
  }

  const endIndex = stopAfter ? STAGES.findIndex((stage) => stage.id === stopAfter) + 1 : STAGES.length;
  const scheduled = STAGES.slice(startIndex, endIndex);
  const running = new Map<string, Promise<void>>();
  const qaRuns = new Map<string, Promise<void>>();
  const queue: Promise<void>[] = [];
  let executionLock = Promise.resolve();
  const runQa = async (task: QaTask) => {
    const id = task.id;
    const stage = { id, stateStage: id, role: "tester" as const, dependsOn: [] };
    const { inputs, missing } = qaInputs(task, workflow?.qa, handoffs, { ...reusable, ...externalInputs },
      approved(), stages, { projectId: snapshot?.projectId ?? "agent-office", runId: options.runId, requirementVersion, requirementHash });
    if (missing.length) {
      const summary = "Missing dependencies: " + missing.join(", ");
      stages[id] = { taskId: id, status: "blocked", summary };
      await doneStage(runDir, id, "Tester", summary, true);
      return;
    }
    if (task.taskCategory !== "planning" && task.requiredArtifacts.some(key => unitGatedInputs.includes(key))) {
      const problem = await unitGate();
      if (problem) {
        const summary = "Missing dependencies: unit test evidence · " + problem;
        stages[id] = { taskId: id, status: "blocked", summary };
        await doneStage(runDir, id, "Tester", summary, true);
        return;
      }
    }
    await executeStage(stage, id, undefined, inputs);
  };
  const dispatchQa = (task: QaTask) => {
    const dependencies = task.dependencies.map(id => TASKS.find(node => node.id === id)?.stage ?? id);
    const waits = dependencies.map(id => running.get(id) ?? qaRuns.get(id));
    if (task.requiredArtifacts.some(key => buildInputs.includes(key))) {
      for (const id of ["frontend", "backend", "review"]) {
        if (running.has(id)) waits.push(running.get(id));
      }
    }
    if (task.id === "automation-test-prep") waits.push(...qaRuns.values());
    if (task.taskCategory === "completion") waits.push(...qaRuns.values());
    const promise = Promise.all(waits).then(async () => {
      if (task.taskCategory === "planning") {
        while (queue.length >= QA_PLANNING_LIMIT) await Promise.race(queue);
        const current = runQa(task);
        queue.push(current);
        try { await current; } finally { queue.splice(queue.indexOf(current), 1); }
      } else {
        const current = executionLock.then(() => runQa(task));
        executionLock = current.catch(() => undefined);
        await current;
      }
    });
    qaRuns.set(task.id, promise);
  };
  const review = qaTasks.find(task => task.id === "requirement-review");
  for (const stage of scheduled) {
    if (workflow && stage.role === "tester") continue;
    if (stage.id === "report") continue;
    if (workflow && stage.id !== "ba") {
      if (stages.approval?.status === "blocked") break;
      const dependencies = stage.dependsOn.map(id => running.get(id));
      running.set(stage.id, Promise.all(dependencies).then(() => executeStage(stage)));
      continue;
    }
    if (stage.parallelGroup) {
      if (executedGroups.has(stage.parallelGroup)) continue;
      executedGroups.add(stage.parallelGroup);
      const group = scheduled.filter((item) => item.parallelGroup === stage.parallelGroup);
      await Promise.all(group.map((item) => executeStage(item)));
    } else {
      await executeStage(stage);
    }

    if (stage.id === "ba" && stages.ba?.status === "completed" && previousRequirements && !options.force &&
        snapshot?.before?.content !== requirement) {
      const report = handoffs["ba-ba"]?.artifacts.find((item) => item.name === BA_REQUIREMENTS_JSON);
      impact = affectedRoles(report?.content ?? null);
    }

    if (stage.id !== "ba" || stages.ba?.status !== "completed") continue;
    if (review) {
      dispatchQa(review);
      await qaRuns.get(review.id);
    }
    const hasNext = qaTasks.some(task => task !== review) ||
      scheduled.some((next) => next.role !== "ba" && isRequested(next) && (!impact || impact.has(next.role)));
    if (!hasNext) continue;

    const taskId = "01-approval";
    if (options.autoApprove) {
      await beginStage(runDir, taskId, "Human");
      await doneStage(runDir, taskId, "Human", "Requirement approved (CI mode)");
    } else {
      logger.info("Waiting for requirement approval");
      const decision = await waitForApproval(runDir, 30);
      if (decision !== "approve") {
        stages.approval = { taskId, status: "blocked", summary: decision === "reject" ? "Requirement rejected" : "Approval timed out" };
        break;
      }
    }
    stages.approval = { taskId, status: "completed", summary: "Requirement approved" };
  }
  if (workflow && stages.approval?.status !== "blocked") {
    for (const task of qaTasks) {
      if (!qaRuns.has(task.id)) dispatchQa(task);
    }
  }
  await Promise.all([...running.values(), ...qaRuns.values()]);
  await Promise.all([...unitRuns.values()]);
  const qaResult = handoffs["test-report"]?.artifacts[0]?.content;
  if (qaResult && (parseObject(qaResult)?.data as { verdict?: string })?.verdict === "PASS" &&
      !qaTasks.some(task => stages[task.id]?.status !== "completed")) {
    const summary = "QA Sign-off / Completed";
    await doneStage(runDir, "qa-sign-off", "Tester", summary);
    stages.signoff = { taskId: "qa-sign-off", status: "completed", summary };
  }

  const verification = scheduled.filter((stage) => ["review", "test", "regression"].includes(stage.id));
  for (let round = 1; round <= 2; round++) {
    const issue = verification.find((stage) => handoffs[stages[stage.id]?.taskId]?.status === "changes_required");
    if (!issue) break;
    const findings = handoffs[stages[issue.id].taskId];
    const owners = new Set(findings.nextActions.map((action) => action.agent?.toLowerCase()));
    const developers = scheduled.filter((stage) =>
      (stage.id === "frontend" || stage.id === "backend") && stages[stage.id]?.status === "completed" && owners.has(stage.role),
    );
    if (!developers.length || developers.length !== owners.size) {
      stages[issue.id].summary += " (Missing or unavailable bug owner)";
      break;
    }
    for (const developer of developers) {
      const key = developer.id + "-fix-" + round;
      await executeStage({ ...developer, stateStage: "bug-fix-" + developer.id + "-" + round }, key, findings);
      if (stages[key]?.status !== "completed") {
        stages[issue.id] = stages[key];
        break;
      }
    }
    if (developers.some((developer) => stages[developer.id + "-fix-" + round]?.status !== "completed")) break;

    for (const stage of verification) {
      if (!isRequested(stage)) continue;
      const key = stage.id + "-retry-" + round;
      await executeStage({ ...stage, stateStage: stage.stateStage + "-retry-" + round }, key);
      stages[stage.id] = stages[key];
      if (stages[key]?.status !== "completed") break;
    }
  }

  const reportStage = scheduled.find((stage) => stage.id === "report");
  if (!workflow && reportStage && isRequested(reportStage) && stages.test?.status === "completed" &&
      (!stages.regression || stages.regression.status === "completed")) {
    await executeStage(reportStage);
  }
  if (stages.regression?.status === "completed" && stages.test?.status === "completed" &&
      (!isRequested(stageById.get("review")!) || stages.review?.status === "completed") &&
      (!reportStage || !isRequested(reportStage) || stages.report?.status === "completed")) {
    const taskId = "qa-sign-off";
    const summary = "QA Sign-off / Completed";
    await beginStage(runDir, taskId, ROLE_LABELS.tester);
    await doneStage(runDir, taskId, ROLE_LABELS.tester, summary);
    stages.signoff = { taskId, status: "completed", summary };
  }

  const allStages = [...STAGES, ...qaTasks.map(task => ({ id: task.id, stateStage: task.id }))];
  const failedStage = allStages.find((stage) => stages[stage.id]?.status === "failed");
  const blockedStage = allStages.find((stage) => stages[stage.id]?.status === "blocked");

  const usageRecords = await readExecutions(runDir);
  const usageSummary = usageRecords.length > 0 ? summarizeUsage(usageRecords) : null;

  let message: string;
  let status: WorkflowResult["status"];
  if (stages.approval?.status === "blocked") {
    message = stages.approval.summary;
    status = "blocked";
  } else if (failedStage) {
    message = `${failedStage.stateStage} ล้มเหลว: ${stages[failedStage.id].summary}`;
    status = "failed";
  } else if (blockedStage) {
    message = `${blockedStage.stateStage} ถูก block: ${stages[blockedStage.id].summary}`;
    status = "blocked";
  } else {
    const passed = new Set(Object.values(stages).filter((stage) => stage.status === "completed").map((stage) => stage.taskId)).size;
    const skipped = Object.values(stages).filter((stage) => stage.status === "skipped").length;
    message = `เสร็จ ${passed} stage${skipped ? `, skipped ${skipped}` : ""}`;
    status = "completed";
  }

  let publishedFiles: string[] | undefined;
  if (status === "completed" && options.projectDir) {
    try {
      if (await readFile(path.resolve(options.requirementPath), "utf8") !== requirement) {
        throw new Error("requirement ถูกแก้ไขระหว่างรอบงาน ให้เริ่มรอบใหม่จากไฟล์ล่าสุด");
      }
      publishedFiles = await publishProjectOutputs(
        options.projectDir,
        options.requirementPath,
        runDir,
        Object.values(handoffs),
        (role) => profiles[role].writeAccess,
      );
      if (publishedFiles.length) message += ` · บันทึก ${publishedFiles.length} ไฟล์ในโฟลเดอร์โปรเจกต์`;
    } catch (error) {
      status = "failed";
      message = `บันทึกผลลงโฟลเดอร์โปรเจกต์ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`;
      await errorRun(runDir, message);
    }
  }
  if (status === "completed" && snapshot?.before && stages.ba?.status === "completed") {
    message += ` · BA เทียบ requirement v${snapshot.before.version} → v${snapshot.version}`;
  }

  const result: WorkflowResult = {
    runId: options.runId,
    runDir,
    status,
    stages,
    handoffs,
    publishedFiles,
    usage: usageSummary
      ? {
          totalInputTokens: usageSummary.totalInputTokens,
          totalOutputTokens: usageSummary.totalOutputTokens,
          totalCostUsd: usageSummary.totalCostUsd,
          executions: usageSummary.executions,
        }
      : null,
    message,
  };

  await finishRun(runDir, status === "completed" ? "pass" : "fail", message);
  await writeJson(path.join(officeDir(runDir), "workflow-result.json"), result);
  return result;
}
