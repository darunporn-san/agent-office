import { readFile } from "node:fs/promises";
import path from "node:path";
import { REQUIREMENT_RUN_SNAPSHOT, type ProjectInfo, type RequirementInfo, type RequirementRunSnapshot } from "@/data/projects";
import { getDb } from "./db";
import { findBaOutput, hasCompletedBa, listRuns } from "./project-runs";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN, renderRequirementsMarkdown } from "./requirements-markdown";
import { runDir } from "./runner";
import { QA_TASKS } from "@/data/qa";
import { SOL_MODEL } from "@/config/agents";
import type { Handoff } from "../../orchestrator/types";

const pending = new Map<string, Promise<unknown>>();

export function withRequirementLock<T>(projectId: string, work: () => Promise<T>): Promise<T> {
  const next = (pending.get(projectId) ?? Promise.resolve()).catch(() => {}).then(work);
  pending.set(projectId, next);
  return next.finally(() => {
    if (pending.get(projectId) === next) pending.delete(projectId);
  });
}

export async function findBaBaseline(project: ProjectInfo, runs?: Awaited<ReturnType<typeof listRuns>>) {
  for (const run of runs ?? await listRuns(project)) {
    if (!run.state?.finished || run.state.error || run.state.result?.passed === false || !hasCompletedBa(run.state)) continue;
    try {
      const office = path.join(runDir(run.runId), ".agent-office");
      const context = JSON.parse(await readFile(path.join(office, "context", "ba-ba.json"), "utf8"));
      const content = context?.inputs?.currentRequirement;
      if (typeof content !== "string" || !content.trim()) continue;
      const markdown = await findBaOutput(run.runId, BA_REQUIREMENTS_MARKDOWN);
      const json = await findBaOutput(run.runId, BA_REQUIREMENTS_JSON);
      const source = json ?? markdown;
      if (!source) continue;
      const text = await readFile(source, "utf8");
      const report = json ? renderRequirementsMarkdown(text) : text;
      if (!report?.trim()) continue;
      const snapshot = await readFile(path.join(office, REQUIREMENT_RUN_SNAPSHOT), "utf8")
        .then((raw) => JSON.parse(raw) as RequirementRunSnapshot)
        .catch(() => null);
      const artifacts: Record<string, string> = {};
      if (json) artifacts["requirements.json"] = text;
      const previous = await readFile(path.join(office, "handoffs", "ba-ba.json"), "utf8")
        .then(raw => JSON.parse(raw) as Handoff).catch(() => null);
      const baHandoff = json && previous?.status === "completed" && previous.runId === run.runId &&
        previous.artifacts?.[0]?.content === text && context.model === SOL_MODEL &&
        !snapshot?.workflow?.disabled.some(id => id === "analysis" || id === "criteria")
        ? previous : undefined;
      for (const [stage, names] of [
        ["sa-sa", ["architecture.json", "implementation-plan.json", "openapi.yaml"]],
        ["ux-ui-uxui", ["design-spec.json"]],
        ["backend-backend", ["backend-result.json"]],
        ["frontend-frontend", ["frontend-result.json"]],
        ["test-plan-tester", ["test-plan.json"]],
        ["test-cases-tester", ["test-cases.json"]],
      ] as const) {
        const handoff = await readFile(path.join(office, "handoffs", stage + ".json"), "utf8")
          .then((raw) => JSON.parse(raw)).catch(() => null);
        if (handoff?.status !== "completed" || !Array.isArray(handoff.artifacts)) continue;
        for (const item of handoff.artifacts) {
          if (typeof item?.path !== "string") continue;
          const name = path.basename(item.path);
          if (names.some((key) => key === name) && typeof item.content === "string") artifacts[name] = item.content;
        }
      }
      for (const task of QA_TASKS) {
        if (task.taskCategory !== "planning" || !run.state.stages.some(stage => stage.name === task.id && stage.status === "completed")) continue;
        const handoff = await readFile(path.join(office, "handoffs", task.id + ".json"), "utf8")
          .then(raw => JSON.parse(raw)).catch(() => null);
        const output = handoff?.artifacts?.[0];
        if (handoff?.status !== "completed" || typeof output?.content !== "string") continue;
        const payload = JSON.parse(output.content);
        if (payload.projectId === project.id && payload.runId === run.runId && payload.taskId === task.id &&
            payload.requirementVersion === `${snapshot?.version}.0.0` && payload.artifactVersion === 1) {
          artifacts[task.outputArtifacts[0]] = JSON.stringify(payload.data);
        }
      }
      return {
        content,
        report,
        artifacts,
        baHandoff,
        savedAt: run.updatedAt,
        version: snapshot?.content === content && Number.isSafeInteger(snapshot.version) ? snapshot.version : undefined,
      };
    } catch {
      // Older or incomplete artifacts may not have a usable before snapshot.
    }
  }
  return null;
}

type BaBaseline = Awaited<ReturnType<typeof findBaBaseline>>;

function latestVersion(projectId: string) {
  return getDb().prepare(
    "SELECT version, content FROM project_requirement_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
  ).get(projectId) as { version: number; content: string } | undefined;
}

export function getRequirementVersion(projectId: string, version: number) {
  return getDb().prepare(
    "SELECT version, content FROM project_requirement_versions WHERE project_id = ? AND version = ?",
  ).get(projectId, version) as { version: number; content: string } | undefined;
}

function recordLatest(projectId: string, content: string, savedAt: number): number {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = latestVersion(projectId);
    const version = current?.content === content ? current.version : (current?.version ?? 0) + 1;
    if (version !== current?.version) {
      db.prepare("INSERT INTO project_requirement_versions VALUES (?, ?, ?, ?)").run(projectId, version, content, savedAt);
    }
    db.exec("COMMIT");
    return version;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function versionedRequirement(project: ProjectInfo, info: RequirementInfo, baseline?: BaBaseline): Promise<RequirementInfo> {
  if (info.exists && !latestVersion(project.id)) {
    const initial = baseline === undefined ? await findBaBaseline(project) : baseline;
    if (initial && !latestVersion(project.id)) recordLatest(project.id, initial.content, Math.trunc(initial.savedAt));
  }
  if (info.exists && baseline && !baselineVersion(project.id, baseline)) {
    recordLatest(project.id, baseline.content, Math.trunc(baseline.savedAt));
  }
  const version = info.exists ? recordLatest(project.id, info.preview, Math.trunc(info.updatedAt ?? Date.now())) : undefined;
  const versions = getDb().prepare(
    "SELECT version, saved_at AS savedAt FROM project_requirement_versions WHERE project_id = ? ORDER BY version DESC",
  ).all(project.id) as unknown as NonNullable<RequirementInfo["versions"]>;
  return { ...info, version, versions };
}

export function baselineVersion(projectId: string, baseline: NonNullable<BaBaseline>): number | undefined {
  if (baseline.version && getRequirementVersion(projectId, baseline.version)?.content === baseline.content) {
    return baseline.version;
  }
  const entry = getDb().prepare(
    "SELECT version FROM project_requirement_versions WHERE project_id = ? AND content = ? ORDER BY version DESC LIMIT 1",
  ).get(projectId, baseline.content) as { version: number } | undefined;
  return entry?.version;
}
