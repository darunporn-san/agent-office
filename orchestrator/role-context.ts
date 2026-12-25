import { ROLE_KEYS, type RoleKey } from "./types.ts";

type Fields = Record<string, unknown>;

export function parseObject(text?: string | null): Fields | undefined {
  if (!text) return;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Fields;
  } catch {
    return;
  }
}

// Only an explicit, complete impact assessment can exclude agents on an update.
export function affectedRoles(text: string | null): Set<RoleKey> | undefined {
  const impact = parseObject(text)?.impact as Fields | undefined;
  if (impact?.complete !== true || !Array.isArray(impact.roles) || !Array.isArray(impact.ids)) return;
  if (!impact.ids.length || !impact.ids.every((id) => typeof id === "string" && id.trim())) return;
  if (!impact.roles.length || !impact.roles.every((role) => ROLE_KEYS.includes(role))) return;
  return new Set(impact.roles);
}

function entries(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item)) : [];
}

function owns(item: Fields, role: RoleKey): boolean {
  const owner = item.owner ?? item.role ?? item.agent ?? item.owners;
  const names = Array.isArray(owner) ? owner : [owner];
  return names.some((name) => typeof name === "string" && name.toLowerCase().replace(/\//g, "-") === role);
}

export function assignedTasks(plan: Fields | undefined, role: RoleKey) {
  return entries(plan?.tasks).filter((task) => owns(task, role));
}

export function technicalDesign(architecture: Fields, role: RoleKey, tasks: Fields[]) {
  const { projectMode, projectType, stack, constraints, modules, decisions, dataFlow } = architecture;
  const targets = new Set<unknown>(tasks.flatMap((task) => [task.module, task.modules, task.moduleIds].flat())
    .filter((target) => typeof target === "string" && target.length > 0));
  const relevant = (value: unknown) => entries(value).filter((item) =>
    owns(item, role) || targets.has(item.id) || targets.has(item.name) || item.shared === true,
  );
  return { projectMode, projectType, stack, constraints, modules: relevant(modules),
    decisions: relevant(decisions), dataFlow: relevant(dataFlow) };
}

const screen = /\b(?:ui|ux|screen|button|layout|form|mobile|display|navigation|responsive|dialog|page)\b|หน้าจอ|ปุ่ม|แสดง|หน้าสรุป|หน้าเว็บ|แผง|มือถือ|เลือก|แตะ|สี|รูปแบบ/i;
const idPattern = /\b(?:FR|NFR|US|AC|BR|EC|OQ|DEC)-\d+\b/g;

export function requirementSlice(text: string, role: RoleKey, tasks: Fields[], useImpact = false) {
  const data = parseObject(text);
  const markdown = data?.["requirements.md"] ?? data?.markdown;
  const ids = new Set(JSON.stringify(tasks).match(idPattern) ?? []);
  const changed = useImpact && affectedRoles(text) ? new Set((data?.impact as { ids: string[] }).ids) : undefined;
  const scope = data?.scope as Record<string, string[]> | undefined;
  const matches = (id: string, body: string) => {
    if (changed && !changed.has(id) && !body.match(idPattern)?.some((ref) => changed.has(ref))) return false;
    if (role === "tester") return id.startsWith("AC-") || id.startsWith("EC-");
    if (role === "ux-ui") return Array.isArray(scope?.[id]) ? scope[id].includes(role) : screen.test(body);
    return ids.has(id);
  };
  if (typeof markdown === "string") {
    const blocks = markdown.split(/(?=^#{2,6}\s)/m);
    return blocks.filter((block) => {
      const title = block.split("\n", 1)[0];
      const id = title.match(idPattern)?.[0];
      if (id) return matches(id, block);
      return role === "ux-ui" && /^(?:#{2,6}\s+)(?:\d+\.\s*)?(?:UI|Screen|หน้าจอ|การจัดหน้าจอ)/i.test(title);
    }).join("\n").trim();
  }
  if (!data) return;
  const sections = ["functionalRequirements", "nonFunctionalRequirements", "userStories", "acceptanceCriteria", "edgeCases"];
  const result: Fields = {};
  for (const key of sections) {
    const items = entries(data[key]).filter((item) => {
      const id = String(item.id ?? "");
      if (!id && role === "tester" && key === "acceptanceCriteria") return true;
      return matches(id, JSON.stringify(item));
    });
    if (items.length) result[key] = items;
  }
  if (role === "ux-ui") {
    for (const key of ["screens", "uiRequirements", "designConstraints"]) if (data[key]) result[key] = data[key];
  }
  return result;
}
