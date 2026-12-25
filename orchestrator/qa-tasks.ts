import { createHash } from "node:crypto";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { QA_TASKS, qaById, type QaSettings } from "../src/data/qa.ts";
import { parseObject, requirementSlice } from "./role-context.ts";
import type { Handoff, StageRecord } from "./types.ts";
import { validateSchema } from "./handoff-validator.ts";
import { PROJECT_ROOT } from "./paths.ts";

export type QaTask = typeof QA_TASKS[number];
export type Inputs = Record<string, string>;
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");

export function qaInputs(task: QaTask, settings: QaSettings | undefined, handoffs: Record<string, Handoff>,
  prior: Inputs, approved: boolean, stages: Record<string, StageRecord>) {
  const data: Inputs = { ...prior, ...settings?.approved };
  const results: Record<string, unknown> = {};
  for (const handoff of Object.values(handoffs)) {
    if (handoff.status !== "completed" && handoff.agent !== "tester") continue;
    for (const artifact of handoff.artifacts) {
      if (!artifact.content) continue;
      const name = path.basename(artifact.path);
      if (handoff.agent !== "tester") data[name] = artifact.content;
      else {
        const payload = parseObject(artifact.content);
        if (!payload) continue;
        if (handoff.status === "completed") data[name] = JSON.stringify(payload.data);
        if (payload.category === "execution" || payload.category === "completion") {
          results[handoff.taskId] = {
            category: payload.category,
            targetBuild: payload.targetBuild,
            environment: payload.environment,
            testScope: payload.testScope,
            status: payload.status,
            evidenceReferences: payload.evidenceReferences,
            data: payload.data,
          };
        }
      }
    }
  }
  const requirements = data["requirements.json"] ?? data["approved-requirements"];
  if (approved && requirements) {
    data["approved-requirements"] = requirements;
    const section = requirementSlice(requirements, "tester", []);
    if (section && Object.keys(section).length) data["acceptance-criteria"] = JSON.stringify(section);
  }
  const ui = parseObject(data["design-spec.json"]);
  if (ui?.userFlow || ui?.userFlows) data["user-flow"] = JSON.stringify(ui.userFlow ?? ui.userFlows);
  if (ui?.screens || ui?.interfaces) data["interface-specs"] = JSON.stringify(ui.screens ?? ui.interfaces);
  const review = parseObject(data["review-report.json"]);
  if (review?.testableBuild === true) {
    data["testable-build"] = data["review-report.json"];
    if (review.integratedBuild === true) data["integrated-build"] = data["review-report.json"];
    if (review.integratedComponents === true) data["integrated-components"] = data["review-report.json"];
  }
  for (const role of ["backend", "frontend"]) {
    const file = data[role + "-result.json"];
    const result = parseObject(file);
    if (!result) continue;
    if (result.testableBuild === true) data["testable-build"] = file;
    if (result.integratedBuild === true) data["integrated-build"] = file;
    if (result.integratedComponents === true) data["integrated-components"] = file;
    if (typeof result.targetBuild === "string" && result.targetBuild.trim()) data["target-build"] = result.targetBuild;
    if (role === "backend" && result.apiReady === true) data["api-ready"] = file;
    if (role === "frontend" && result?.uiReady === true) data["ui-ready"] = file;
  }
  if (settings?.targetBuild) data["target-build"] = settings.targetBuild;
  if (settings?.targetBuild && settings.environment && settings.targetUrl) {
    data["testable-build"] ??= JSON.stringify({ targetBuild: settings.targetBuild, environment: settings.environment, targetUrl: settings.targetUrl });
  }
  if (settings?.environment) data["test-environment"] = settings.environment;
  if (settings?.targetUrl) data["target-url"] = settings.targetUrl;
  if (Object.keys(results).length) data["execution-results"] = JSON.stringify(results);
  const cases = QA_TASKS.filter(t => t.id.endsWith("-test-cases") && data[t.outputArtifacts[0]]);
  if (cases.length) data["test-cases"] = JSON.stringify(cases.map(t => data[t.outputArtifacts[0]]));
  const inputs: Inputs = {};
  for (const key of task.requiredArtifacts) if (data[key]?.trim()) inputs[key] = data[key];
  if (task.id === "functional-test-cases" && requirements) {
    const source = parseObject(requirements);
    const rules = source?.businessRules ?? String(source?.["requirements.md"] ?? source?.markdown ?? "")
      .split(/(?=^#{2,6}\s)/m).filter(section => /^#{2,6}\s+BR-/m.test(section));
    inputs.businessRules = JSON.stringify(rules);
  }
  if (task.id === "ui-test-cases" && data["user-flow"]) inputs["user-flow"] = data["user-flow"];
  if (task.id === "test-report") {
    if (data["acceptance-criteria"]) inputs["acceptance-criteria"] = data["acceptance-criteria"];
    inputs.coverage = JSON.stringify(Object.fromEntries(QA_TASKS.filter(t => t.id !== task.id && stages[t.id])
      .map(t => [t.id, stages[t.id].status])));
  }
  if (task.taskCategory !== "planning" && task.id !== "test-report") {
    for (const key of ["target-build", "test-environment", "target-url"]) if (data[key]) inputs[key] = data[key];
  }
  const missing = task.requiredArtifacts.filter(key => !inputs[key]);
  if (task.id !== "requirement-review" && !approved) missing.push("requirement-approval");
  if (task.taskCategory !== "planning" && task.id !== "test-report" && settings?.mode === "qa-only") {
    for (const key of ["target-build", "test-environment", "target-url"]) if (!inputs[key] && !missing.includes(key)) missing.push(key);
  }
  return { inputs, missing, results };
}

export function qaPath(runId: string, task: QaTask, attempt: number) {
  return `.agent-office/artifacts/qa/${runId}/${task.id}/${attempt}/${task.outputArtifacts[0]}`;
}

export async function storeQaArtifact(runDir: string, handoff: Handoff, attempt: number, inputs: Inputs,
  projectId: string, settings?: QaSettings) {
  const task = qaById.get(handoff.taskId)!;
  const output = handoff.artifacts[0];
  const file = qaPath(handoff.runId, task, attempt);
  const data = parseObject(output?.content);
  if (!data || !Object.keys(data).length || output.path !== file || handoff.artifacts.length !== 1 || handoff.changedFiles.length) {
    throw new Error("Expected one JSON artifact at " + file);
  }
  const executing = task.taskCategory !== "planning" && task.id !== "test-report";
  const status = executing || task.id === "test-report" ? String(data.verdict ?? "") : handoff.status;
  const evidence = Array.isArray(data.evidenceReferences) ? data.evidenceReferences : [];
  if (executing && !["PASS", "FAIL", "BLOCKED", "SKIPPED", "NOT_RUN"].includes(status)) throw Error("Invalid test verdict");
  if (executing && ["PASS", "FAIL"].includes(status) && (!evidence.length ||
      !evidence.every(item => typeof item === "string" && item.trim()))) throw Error("Missing execution evidence");
  if (!executing && task.id !== "test-report" && ("verdict" in data || evidence.length)) throw Error("Planning cannot report execution results");
  if (executing && status !== "PASS") handoff.status = status === "FAIL" ? "changes_required" : status === "SKIPPED" ? "skipped" : "blocked";
  const payload = {
    projectId, runId: handoff.runId, taskId: task.id, attempt, artifactVersion: 1,
    requirementVersion: handoff.requirementVersion, category: task.taskCategory,
    sourceArtifactVersions: Object.fromEntries(Object.entries(inputs).map(([key, text]) => [key, digest(text)])),
    targetBuild: settings?.targetBuild ?? inputs["target-build"] ?? null,
    environment: settings?.environment ?? inputs["test-environment"] ?? null,
    testScope: task.taskName, status, evidenceReferences: evidence, data,
  };
  const schema = JSON.parse(await readFile(path.join(PROJECT_ROOT, "schemas", "qa-artifact.schema.json"), "utf8"));
  const errors = validateSchema(payload, schema);
  if (errors.length) throw Error(errors.join("; "));
  output.name = task.outputArtifacts[0];
  output.content = JSON.stringify(payload, null, 2);
  const target = path.join(runDir, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, output.content, { flag: "wx" });
}

export function aggregateQa(inputs: Inputs, stages: Record<string, StageRecord>, enabled: string[]) {
  const results = parseObject(inputs["execution-results"]) ?? {};
  const checks = QA_TASKS.filter(task => task.taskCategory !== "planning" && task.id !== "test-report" && enabled.includes(task.id));
  const coverage = checks.map(task => {
    const result = results[task.id] as { status: string; data: unknown; evidenceReferences: string[] } | undefined;
    return { taskId: task.id, status: result?.status ?? stages[task.id]?.status?.toUpperCase() ?? "NOT_RUN",
      evidenceReferences: result?.evidenceReferences ?? [], result: result?.data };
  });
  const mapped = new Set(coverage.flatMap(item => {
    const result = item.result as { acceptanceCriteriaIds?: string[] } | undefined;
    return result?.acceptanceCriteriaIds ?? [];
  }));
  const required = inputs["acceptance-criteria"]?.match(/\bAC-\d+\b/g) ?? [];
  const gaps = [...new Set(required)].filter(id => !mapped.has(id));
  return { coverage, gaps, verdict: coverage.length && !gaps.length && coverage.every(item => item.status === "PASS") ? "PASS"
    : coverage.some(item => item.status === "FAIL") ? "FAIL" : "BLOCKED" };
}
