import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { CHATGPT_SOL, SOL_MODEL } from "../src/config/agents.ts";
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
import { runClaudeCli } from "./claude-cli-runner.ts";
import { runChatGptBa } from "./chatgpt-ba-runner.ts";
import { runOpenAiBa } from "./openai-ba-runner.ts";
import {
  artifactsDir,
  assertInsideRunsRoot,
  contextDir,
  handoffsDir,
  officeDir,
  resolveRunDir,
} from "./paths.ts";
import { publishProjectOutputs } from "./project-output.ts";
import { budgetWarnings, readExecutions, recordExecution, summarizeUsage } from "./token-monitor.ts";
import type { Handoff, RoleKey, StageRecord, WorkflowOptions } from "./types.ts";
import { ROLE_LABELS } from "./types.ts";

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
  { id: "sa", stateStage: "02-sa", role: "sa", dependsOn: ["ba"] },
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
    dependsOn: ["sa"],
    parallelGroup: "development",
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
    dependsOn: ["review"],
    optional: true,
  },
];

export function workflowStagesFor(roles: readonly RoleKey[]) {
  return STAGES.filter((stage) => roles.includes(stage.role));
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
    if (handoff.status !== "completed") return null;
    for (const artifact of handoff.artifacts) {
      const target = path.resolve(runDir, artifact.path);
      assertInsideRunsRoot(target);
      if (!existsSync(target)) return null;
      if (artifact.content === undefined) {
        artifact.content = await readFile(target, "utf8");
      }
    }
    return handoff;
  } catch {
    return null;
  }
}

export type RunnerFn = (
  request: Parameters<typeof runClaudeCli>[0],
  options?: Parameters<typeof runClaudeCli>[1],
) => ReturnType<typeof runClaudeCli>;

export async function runWorkflow(
  options: WorkflowOptions,
  logger: Logger,
  signal?: AbortSignal,
  runner?: RunnerFn,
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
      const record = stages[dependency];
      if (!record) return { ok: false, reason: `dependency ${dependency} ยังไม่ทำงาน` };
      if (record.status === "skipped") {
        const external = team.externalArtifacts[stageById.get(dependency)!.role];
        if (!external || external.length === 0) {
          return {
            ok: false,
            reason: `${dependency} ถูก skip และไม่มี external artifact รองรับ`,
          };
        }
        continue;
      }
      if (record.status !== "completed") {
        return { ok: false, reason: `${dependency} สถานะ ${record.status}` };
      }
    }
    return { ok: true };
  };

  const executeStage = async (stage: StageDefinition, recordKey = stage.id): Promise<void> => {
    const role = stage.role;
    const profile = profiles[role];
    const label = ROLE_LABELS[role];
    const taskId = `${stage.id}-${label.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const requested = requestedRoles.has(role);
    const phaseBlocked = !isExecutableInPhase(role);

    if (phaseBlocked || !requested || !isRoleEnabled(team, role)) {
      const reason = phaseBlocked
        ? `role ${role} ยังไม่เปิด execute ในขอบเขต Phase 1–2 (BA/SA เท่านั้น)`
        : !requested
          ? `role ${role} ไม่อยู่ใน --agents จึงไม่ execute`
          : `agent ${role} ถูก disabled ใน team.json`;
      stages[recordKey] = { taskId, status: "skipped", summary: reason };
      logger.info(`skip ${stage.id}: ${reason}`);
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
    const runAgent = runner ?? (usesChatGpt ? runChatGptBa : model === profile.model ? runClaudeCli : runOpenAiBa);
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
      handoffs,
    });
    const inputHash = hash({
      role,
      model: modelChoice,
      requirementVersion,
      inputs: context.inputs,
    });

    if (!options.force) {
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
    let result: Awaited<ReturnType<typeof runClaudeCli>> | null = null;

    for (let attempt = 0; attempt <= maxRetry; attempt += 1) {
      if (signal?.aborted) {
        lastError = "workflow cancelled";
        break;
      }
      const request = {
        role,
        stage: stage.stateStage,
        runId: options.runId,
        runDir,
        taskId,
        prompt: composePrompt(context),
        systemPrompt: context.systemPrompt,
        model,
        tools: profile.tools.join(","),
        sessionId: crypto.randomUUID(),
        timeoutMs: profile.budget.timeoutMs,
        attempt,
      };

      result = await runAgent(request, {
        signal,
        onLog: (line) => logger.info(`  [${label}] ${line.slice(0, 160)}`),
      });
      await recordExecution(runDir, result);

      if (result.status === "completed" && result.handoff) {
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
      await errorRun(runDir, `${stage.stateStage}: ${summary}`);
      return;
    }

    const written = await writeHandoffArtifacts(runDir, handoff);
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
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, handoff.summary);
      }
      logger.info(`done ${stage.stateStage}: ${handoff.summary}`);
    } else if (handoff.status === "changes_required" && (role === "reviewer" || role === "tester")) {
      if (!(await stateHasStage(runDir, stage.stateStage))) {
        await doneStage(runDir, stage.stateStage, label, handoff.summary);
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
    throw new Error(`ไม่รู้จัก stage "${options.fromStage}" (ba,sa,backend,frontend,review,test)`);
  }
  const stopAfter = options.stopAfter;
  if (stopAfter && !STAGES.some((stage) => stage.id === stopAfter)) {
    throw new Error(`ไม่รู้จัก stage "${stopAfter}" สำหรับ --stop-after`);
  }

  for (const stage of STAGES.slice(startIndex)) {
    if (stage.parallelGroup) {
      if (executedGroups.has(stage.parallelGroup)) continue;
      executedGroups.add(stage.parallelGroup);
      const group = STAGES.filter((item) => item.parallelGroup === stage.parallelGroup);
      await Promise.all(group.map((item) => executeStage(item)));
    } else {
      await executeStage(stage);
    }

    if (stage.id === "sa" && stages.sa?.status === "completed" && !stopAfter) {
      if (options.autoApprove) {
        await beginStage(runDir, "02-approval", "Human");
        await doneStage(runDir, "02-approval", "Human", "auto-approved (CI mode)");
      } else if (options.fromStage !== "backend") {
        logger.info("รอการอนุมัติ architecture จาก Dashboard (Approve/Reject)");
        const decision = await waitForApproval(runDir, 30);
        if (decision !== "approve") {
          const reason = decision === "reject" ? "Human reject architecture" : "หมดเวลารออนุมัติ";
          stages.approval = { taskId: "02-approval", status: "blocked", summary: reason };
          await finishRun(runDir, "fail", reason);
          const usage = summarizeUsage(await readExecutions(runDir));
          return {
            runId: options.runId,
            runDir,
            status: "blocked",
            stages,
            handoffs,
            usage: {
              totalInputTokens: usage.totalInputTokens,
              totalOutputTokens: usage.totalOutputTokens,
              totalCostUsd: usage.totalCostUsd,
              executions: usage.executions,
            },
            message: reason,
          };
        }
        stages.approval = {
          taskId: "02-approval",
          status: "completed",
          summary: "Human approved architecture",
        };
      }
    }

    if (stopAfter === stage.id) {
      logger.info(`หยุดตาม --stop-after ${stage.id} (ไม่รัน stage ถัดไป)`);
      break;
    }
  }

  let fixRound = 0;
  const maxFixRounds = 2;
  while (
    !stopAfter &&
    fixRound < maxFixRounds &&
    (stages.review?.status === "blocked" || stages.test?.status === "blocked")
  ) {
    fixRound += 1;
    const reviewKey = `review-fix-${fixRound}`;
    const testKey = `test-fix-${fixRound}`;
    logger.info(`เริ่ม fix round ${fixRound} (backend) จาก review/test ที่ไม่ผ่าน`);
    const fixDefinition = STAGES.find((stage) => stage.id === "backend")!;
    const fixerStage = `07-fix-${fixRound}`;
    await beginStage(runDir, fixerStage, ROLE_LABELS.backend);
    await executeStage(
      { ...fixDefinition, id: `backend-fix-${fixRound}`, stateStage: fixerStage },
      `backend-fix-${fixRound}`,
    );
    await executeStage(
      { ...STAGES.find((stage) => stage.id === "review")!, stateStage: `05-review-${fixRound}` },
      reviewKey,
    );
    if (stages[reviewKey]?.status === "completed") {
      stages.review = stages[reviewKey];
      await executeStage(
        { ...STAGES.find((stage) => stage.id === "test")!, stateStage: `06-test-${fixRound}` },
        testKey,
      );
    }
    if (stages[testKey]?.status === "completed") {
      stages.test = stages[testKey];
      break;
    }
  }

  const failedStage = STAGES.find((stage) => stages[stage.id]?.status === "failed");
  const blockedStage = STAGES.find((stage) => stages[stage.id]?.status === "blocked");

  const usageRecords = await readExecutions(runDir);
  const usageSummary = usageRecords.length > 0 ? summarizeUsage(usageRecords) : null;

  let message: string;
  let status: WorkflowResult["status"];
  if (failedStage) {
    message = `${failedStage.stateStage} ล้มเหลว: ${stages[failedStage.id].summary}`;
    status = "failed";
  } else if (blockedStage) {
    message = `${blockedStage.stateStage} ถูก block: ${stages[blockedStage.id].summary}`;
    status = "blocked";
  } else {
    const passed = Object.values(stages).filter((stage) => stage.status === "completed").length;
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
