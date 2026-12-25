import path from "node:path";
import type { Handoff, RoleKey } from "./types.ts";
import { qaById } from "../src/data/qa.ts";

export type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  enum?: unknown[];
  additionalProperties?: boolean;
  minLength?: number;
  minItems?: number;
  $schema?: string;
  title?: string;
};

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function validateSchema(value: unknown, schema: Schema, pathLabel = "$"): string[] {
  const errors: string[] = [];
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.includes(typeOf(value))) {
      errors.push(`${pathLabel}: expected ${allowed.join("|")}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.some((item) => item === value)) {
    errors.push(`${pathLabel}: must be one of ${JSON.stringify(schema.enum)}`);
  }
  if (typeof value === "string" && schema.minLength !== undefined && value.length < schema.minLength) {
    errors.push(`${pathLabel}: string too short (min ${schema.minLength})`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${pathLabel}: needs at least ${schema.minItems} items`);
    }
    if (schema.items) {
      value.forEach((item, index) => {
        errors.push(...validateSchema(item, schema.items!, `${pathLabel}[${index}]`));
      });
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in record)) errors.push(`${pathLabel}: missing required field "${key}"`);
    }
    if (schema.properties) {
      for (const [key, child] of Object.entries(schema.properties)) {
        if (key in record) {
          errors.push(...validateSchema(record[key], child, `${pathLabel}.${key}`));
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(record)) {
        if (!(key in schema.properties)) errors.push(`${pathLabel}: unexpected field "${key}"`);
      }
    }
  }
  return errors;
}

export interface HandoffContext {
  runId: string;
  taskId: string;
  role: RoleKey;
  runDir: string;
}

const ARTIFACT_PATH_PREFIXES = [".agent-office/artifacts/", "docs/", "app/", "src/", "tests/", "test/"];

export function validateHandoff(
  handoff: unknown,
  schema: Schema,
  context: HandoffContext,
): string[] {
  const errors = validateSchema(handoff, schema);
  if (errors.length > 0) return errors;

  const typed = handoff as Handoff;
  if (typed.runId !== context.runId) errors.push(`$.runId: expected "${context.runId}"`);
  if (typed.taskId !== context.taskId) errors.push(`$.taskId: expected "${context.taskId}"`);
  if (typed.agent !== context.role) {
    errors.push(`$.agent: expected "${context.role}", got "${typed.agent}"`);
  }

  const checkPath = (label: string, rawPath: string) => {
    if (path.isAbsolute(rawPath) || /^[a-zA-Z]:[\\/]/.test(rawPath)) {
      errors.push(`${label}: path must be relative to run workspace, got "${rawPath}"`);
      return;
    }
    const resolved = path.resolve(context.runDir, rawPath);
    const rel = path.relative(context.runDir, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      errors.push(`${label}: path escapes run workspace: "${rawPath}"`);
    }
  };

  for (const [index, artifact] of typed.artifacts.entries()) {
    const qa = typed.agent === "tester" && qaById.get(typed.taskId);
    if (qa && artifact.path.startsWith(".agent-office/artifacts/qa/")) {
      const prefix = `.agent-office/artifacts/qa/${typed.runId}/${typed.taskId}/`;
      const suffix = artifact.path.slice(prefix.length).split("/");
      if (!artifact.path.startsWith(prefix) || suffix.length !== 2 || !/^\d+$/.test(suffix[0]) || suffix[1] !== qa.outputArtifacts[0]) {
        errors.push("Invalid QA artifact location");
      }
    }
    checkPath(`$.artifacts[${index}].path`, artifact.path);
    if (!ARTIFACT_PATH_PREFIXES.some((prefix) => artifact.path.startsWith(prefix))) {
      errors.push(
        `$.artifacts[${index}].path: must start with one of ${ARTIFACT_PATH_PREFIXES.join(", ")}`,
      );
    }
  }
  for (const [index, changed] of typed.changedFiles.entries()) {
    checkPath(`$.changedFiles[${index}].path`, changed.path);
  }

  if (typed.status === "completed") {
    if (typed.artifacts.length === 0) {
      errors.push("$.artifacts: completed handoff must declare at least one artifact");
    }
    if (typed.blockers.length > 0) {
      errors.push("$.blockers: completed handoff cannot contain blockers");
    }
  }
  if (["blocked", "needs_clarification"].includes(typed.status)) {
    if (typed.blockers.length === 0 && typed.openQuestions.length === 0) {
      errors.push(`$.blockers: status "${typed.status}" must explain blockers or openQuestions`);
    }
  }
  return errors;
}
