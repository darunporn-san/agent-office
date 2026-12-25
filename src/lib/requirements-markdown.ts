export const BA_REQUIREMENTS_JSON = "requirements.json";
export const BA_REQUIREMENTS_MARKDOWN = "requirements.md";

const SECTIONS = new Map([
  ["userStories", "User Stories"],
  ["businessRules", "Business Rules"],
  ["acceptanceCriteria", "Acceptance Criteria"],
  ["edgeCases", "Edge Cases"],
  ["openQuestions", "Open Questions"],
  ["changes", "Requirement Changes"],
]);

const ITEM_FIELDS = ["id", "title", "description", "question"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function markdownText(text: string): string {
  return text
    .trim()
    .replace(/\s*\r?\n\s*/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_\[\]~]/g, "\\$&");
}

function fieldLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").replace(/\bIds\b/g, "IDs");
  return markdownText(words.charAt(0).toUpperCase() + words.slice(1));
}

function scalarText(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value === null ? "—" : markdownText(String(value));
}

function renderField(key: string, value: unknown, indent: string): string[] {
  const field = `${indent}- **${fieldLabel(key)}**`;
  if (isRecord(value)) {
    return [field, ...Object.entries(value).flatMap(([name, item]) => renderField(name, item, indent + "  "))];
  }
  if (Array.isArray(value)) {
    if (!value.length) return [`${field} —`];
    if (value.some((item) => isRecord(item) || Array.isArray(item))) {
      return [field, ...value.flatMap((item) => renderItem(item, indent + "  "))];
    }
    return [`${field} ${value.map(scalarText).join(", ")}`];
  }
  return [`${field} ${scalarText(value)}`];
}

function renderItem(value: unknown, indent: string): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => renderItem(item, indent));
  if (!isRecord(value)) return [`${indent}- ${scalarText(value)}`];

  const fields = new Map(Object.entries(value));
  const intro = ITEM_FIELDS.flatMap((key) => {
    const text = fields.get(key);
    if (typeof text !== "string" || !text.trim()) return [];
    fields.delete(key);
    return [key === "id" ? `**${markdownText(text)}**` : markdownText(text)];
  });
  const detailIndent = intro.length ? indent + "  " : indent;
  const details = [...fields].flatMap(([key, field]) => renderField(key, field, detailIndent));
  return intro.length ? [`${indent}- ${intro.join(" ")}`, ...details] : details;
}

export function renderRequirementsMarkdown(json: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  // Some BA handoffs contain a complete Markdown document in a JSON field.
  for (const document of [data.markdown, data[BA_REQUIREMENTS_MARKDOWN]]) {
    if (typeof document === "string" && document.trim()) {
      return document.trim() + "\n";
    }
  }

  const sections = new Set([...SECTIONS.keys(), ...Object.keys(data)]);
  const lines = ["# BA Requirements"];
  for (const key of sections) {
    if (!Object.hasOwn(data, key)) continue;
    const items = renderItem(data[key], "");
    lines.push("", `## ${SECTIONS.get(key) ?? fieldLabel(key)}`, "", ...(items.length ? items : ["ไม่มีรายการ"]));
  }
  return lines.join("\n") + "\n";
}
