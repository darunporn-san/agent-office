import { createHash } from "node:crypto";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { QA_TASKS, qaById, type QaSettings } from "../src/data/qa.ts";
import { parseObject, requirementSlice } from "./role-context.ts";
import type { Handoff, StageRecord } from "./types.ts";
import { validateSchema } from "./handoff-validator.ts";
import { PROJECT_ROOT } from "./paths.ts";
import qaSchema from "../schemas/qa-artifact.schema.json" with { type: "json" };

export type QaTask = typeof QA_TASKS[number];
export type Inputs = Record<string, string>;
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");

export interface QaIdentity {
  requirementVersion: string;
  projectId: string;
  runId: string;
  requirementHash?: string;
}

export function validQaArtifact(id: string, content: string, revision: string, targetBuild?: string) {
  const payload = parseObject(content);
  const task = qaById.get(id);
  if (!task || !payload || validateSchema(payload, qaSchema).length ||
      payload.taskId !== id || payload.category !== task.taskCategory ||
      payload.requirementVersion !== revision || (targetBuild && payload.targetBuild !== targetBuild) ||
      !payload.data || typeof payload.data !== "object" || !Object.keys(payload.data).length) return false;
  if (task.taskCategory === "planning") return payload.status === "completed";
  if (id === "test-report") return ["PASS", "FAIL"].includes(String(payload.status));
  return ["PASS", "FAIL"].includes(String(payload.status)) && Array.isArray(payload.evidenceReferences) &&
    payload.evidenceReferences.length > 0 && payload.evidenceReferences.every(item => typeof item === "string" && item.trim());
}

export function validBuildInput(name: string, content: string, targetBuild?: string) {
  const data = parseObject(content);
  if (!data || (targetBuild && data.targetBuild && data.targetBuild !== targetBuild)) return false;
  if (name === "testable-build" && data.targetBuild && data.environment && data.targetUrl) {
    try {
      const url = new URL(String(data.targetUrl));
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  }
  return data[name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] === true;
}

export function resolveQaData(settings: QaSettings | undefined, handoffs: Record<string, Handoff>,
  prior: Inputs, approved: boolean, identity?: QaIdentity) {
  const versionMatches = !identity || settings?.requirementVersion + ".0.0" === identity.requirementVersion;
  const data: Inputs = { ...prior, ...(versionMatches ? settings?.approved : undefined) };
  const results: Record<string, unknown> = {};
  const builds = new Set<string>();
  const environments = new Set<string>();
  const targetUrls = new Set<string>();
  const trackBuild = (source: Record<string, unknown>) => {
    if (typeof source.targetBuild === "string" && source.targetBuild.trim()) builds.add(source.targetBuild);
    if (typeof source.environment === "string" && source.environment.trim()) environments.add(source.environment);
    if (typeof source.targetUrl === "string" && source.targetUrl.trim()) targetUrls.add(source.targetUrl);
  };
  for (const handoff of Object.values(handoffs)) {
    if (identity && (handoff.projectId !== identity.projectId || handoff.runId !== identity.runId ||
        handoff.requirementVersion !== identity.requirementVersion)) continue;
    if (handoff.status !== "completed" && handoff.agent !== "tester") continue;
    for (const artifact of handoff.artifacts) {
      if (!artifact.content) continue;
      const name = path.basename(artifact.path);
      if (handoff.agent !== "tester") {
        if (name === "review-report.json" && handoff.agent !== "reviewer") continue;
        if (name.endsWith("-result.json") && name !== handoff.agent + "-result.json") continue;
        if (name === "requirements.json" && handoff.agent !== "ba") continue;
        if (name === "design-spec.json" && handoff.agent !== "ux-ui") continue;
        if (name === "openapi.yaml" && handoff.agent !== "sa") continue;
        if (name === "review-report.json" || name.endsWith("-result.json")) {
          const source = parseObject(artifact.content);
          if (!source || (settings?.targetBuild && source.targetBuild && source.targetBuild !== settings.targetBuild) ||
              (settings?.environment && source.environment && source.environment !== settings.environment) ||
              (settings?.targetUrl && source.targetUrl && source.targetUrl !== settings.targetUrl) ||
              (identity?.requirementHash && source.requirementHash && source.requirementHash !== identity.requirementHash)) continue;
          trackBuild(source);
        }
        data[name] = artifact.content;
      }
      else {
        const payload = parseObject(artifact.content);
        if (!payload) continue;
        if (identity) {
          const source = qaById.get(handoff.taskId);
          if (!source || name !== source.outputArtifacts[0] ||
              payload.projectId !== identity.projectId || payload.runId !== identity.runId ||
              (settings?.environment && payload.environment !== settings.environment) ||
              (settings?.targetUrl && payload.targetUrl && payload.targetUrl !== settings.targetUrl) ||
              (identity.requirementHash && payload.requirementHash && payload.requirementHash !== identity.requirementHash) ||
              (handoff.status !== "completed" && !(handoff.status === "changes_required" && payload.status === "FAIL")) ||
              (source.taskCategory !== "planning" && (!payload.targetBuild || !payload.environment)) ||
              !validQaArtifact(source.id, artifact.content, identity.requirementVersion, settings?.targetBuild)) continue;
          trackBuild(payload);
        }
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
  if (review?.testableBuild === true && (!settings?.targetBuild || !review.targetBuild || review.targetBuild === settings.targetBuild)) {
    data["testable-build"] = data["review-report.json"];
    if (review.integratedBuild === true) data["integrated-build"] = data["review-report.json"];
    if (review.integratedComponents === true) data["integrated-components"] = data["review-report.json"];
  }
  for (const role of ["backend", "frontend"]) {
    const file = data[role + "-result.json"];
    const result = parseObject(file);
    if (!result || (settings?.targetBuild && result.targetBuild && result.targetBuild !== settings.targetBuild)) continue;
    if (result.testableBuild === true) data["testable-build"] = file;
    if (result.integratedBuild === true) data["integrated-build"] = file;
    if (result.integratedComponents === true) data["integrated-components"] = file;
    if (typeof result.targetBuild === "string" && result.targetBuild.trim()) data["target-build"] = result.targetBuild;
    if (role === "backend" && result.apiReady === true) data["api-ready"] = file;
    if (role === "frontend" && result?.uiReady === true) data["ui-ready"] = file;
  }
  if (settings?.targetBuild) data["target-build"] = settings.targetBuild;
  else if (builds.size === 1) data["target-build"] = [...builds][0];
  const verifiedTestableBuild = !!data["testable-build"] && validBuildInput("testable-build", data["testable-build"], settings?.targetBuild);
  if (settings?.targetBuild && settings.environment && settings.targetUrl) {
    data["testable-build"] ??= JSON.stringify({ targetBuild: settings.targetBuild, environment: settings.environment, targetUrl: settings.targetUrl });
  }
  if (settings?.environment) data["test-environment"] = settings.environment;
  if (settings?.targetUrl) data["target-url"] = settings.targetUrl;
  for (const key of ["testable-build", "integrated-build", "integrated-components", "api-ready", "ui-ready"]) {
    if (data[key] && !validBuildInput(key, data[key], settings?.targetBuild)) delete data[key];
  }
  const ambiguous = builds.size > 1 || environments.size > 1 || targetUrls.size > 1;
  if (ambiguous) {
    for (const name of ["testable-build", "integrated-build", "integrated-components", "api-ready", "ui-ready",
      "target-build", "execution-results", "test-cases"]) delete data[name];
    for (const key of Object.keys(results)) delete results[key];
    for (const task of QA_TASKS) delete data[task.outputArtifacts[0]];
    return { data, results, requirements, buildEvidence: "AMBIGUOUS" as const };
  }
  if (Object.keys(results).length) data["execution-results"] = JSON.stringify(results);
  const cases = QA_TASKS.filter(t => t.id.endsWith("-test-cases") && data[t.outputArtifacts[0]]);
  if (cases.length) data["test-cases"] = JSON.stringify(cases.map(t => data[t.outputArtifacts[0]]));
  return { data, results, requirements, buildEvidence: verifiedTestableBuild ? "VERIFIED" as const :
    data["testable-build"] ? "CONFIGURED" as const : "MISSING" as const };
}

export function qaInputs(task: QaTask, settings: QaSettings | undefined, handoffs: Record<string, Handoff>,
  prior: Inputs, approved: boolean, stages: Record<string, StageRecord>, identity?: QaIdentity) {
  const { data, results, requirements } = resolveQaData(settings, handoffs, prior, approved, identity);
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
