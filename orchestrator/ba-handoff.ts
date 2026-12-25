import { validateHandoff, type Schema } from "./handoff-validator.ts";
import { BA_REQUIREMENTS_JSON } from "../src/lib/requirements-markdown.ts";
import type { AgentRunRequest, Handoff } from "./types.ts";

export const BA_ARTIFACT = `.agent-office/artifacts/${BA_REQUIREMENTS_JSON}`;

// Strict Structured Outputs represents omitted optional fields as null.
export function structuredBaSchema({ $schema: _draft, ...schema }: Schema): Schema {
  if (schema.items) schema.items = structuredBaSchema(schema.items);
  if (schema.properties) {
    const required = new Set(schema.required);
    schema.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, property]) => {
      const { type } = property;
      const field = !required.has(key) && type
        ? { ...property, type: [...(Array.isArray(type) ? type : [type]), "null"] }
        : property;
      return [key, structuredBaSchema(field)];
    }));
    schema.required = Object.keys(schema.properties);
  }
  return schema;
}

export function parseBaHandoff(text: string, schema: Schema, request: Pick<AgentRunRequest, "runId" | "taskId" | "role" | "runDir">) {
  let output: unknown;
  try {
    output = JSON.parse(text, (_key, value) => value === null ? undefined : value);
  } catch {
    return { output, handoff: null, errors: ["Model did not return a valid JSON handoff."] };
  }
  const errors = validateHandoff(output, schema, request);
  if (errors.length) return { output, handoff: null, errors };

  const handoff = output as Handoff;
  const [artifact] = handoff.artifacts;
  if (handoff.artifacts.length > 1 || (artifact && artifact.path !== BA_ARTIFACT)) {
    errors.push(`BA may only return ${BA_ARTIFACT}`);
  } else if (handoff.status === "completed" && !artifact?.content?.trim()) {
    errors.push(`BA did not return ${BA_ARTIFACT} with content`);
  } else if (artifact?.content !== undefined) {
    try {
      const content: unknown = JSON.parse(artifact.content);
      if (!content || typeof content !== "object" || Array.isArray(content)) {
        errors.push(`${BA_ARTIFACT} must contain a JSON object`);
      }
    } catch {
      errors.push(`${BA_ARTIFACT} must contain a JSON object`);
    }
  }
  return { output, handoff: errors.length ? null : handoff, errors };
}
