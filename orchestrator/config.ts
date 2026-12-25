import { readFile } from "node:fs/promises";
import { agents as MODEL_MAP } from "../src/config/agents.ts";
import { teamConfigPath, tokenBudgetsPath } from "./paths.ts";
import { ROLE_KEYS, type RoleKey } from "./types.ts";

export interface RoleBudget {
  inputTarget: number;
  outputTarget: number;
  maxRetry: number;
  timeoutMs: number;
}

export interface TeamConfig {
  agents: Record<string, { enabled: boolean }>;
  externalArtifacts: Record<string, Array<{ name: string; path: string }>>;
}

export interface RoleProfile {
  key: RoleKey;
  label: string;
  model: string;
  tools: string[];
  writeAccess: boolean;
  budget: RoleBudget;
}

const DEFAULT_BUDGET: RoleBudget = {
  inputTarget: 12000,
  outputTarget: 3000,
  maxRetry: 1,
  timeoutMs: 180000,
};

/**
 * Phase 1–2 ได้รับอนุมัติให้ execute จริงเฉพาะ BA/SA
 * role อื่นมี definition, permission และ context contract พร้อม แต่ยังไม่ execute
 * เปลี่ยนขอบเขตภายหลังได้ด้วย env: AGENT_EXECUTABLE_ROLES=ba,sa,backend
 * (การขยายขอบเขตต้องได้รับอนุมัติก่อน)
 */
function resolveExecutableRoles(): readonly RoleKey[] {
  const raw = process.env.AGENT_EXECUTABLE_ROLES;
  if (!raw) return ["ba", "sa"];
  if (raw.trim().toLowerCase() === "all") return ROLE_KEYS;
  const parts = raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  const invalid = parts.filter((item) => !(ROLE_KEYS as readonly string[]).includes(item));
  if (invalid.length > 0) {
    throw new Error(`AGENT_EXECUTABLE_ROLES มี role ไม่รู้จัก: ${invalid.join(", ")}`);
  }
  return parts as RoleKey[];
}

export const EXECUTABLE_ROLES: readonly RoleKey[] = resolveExecutableRoles();

export function isExecutableInPhase(role: RoleKey, stageId?: string): boolean {
  // A selected Tester can prepare cases without any execution tools by default.
  if (role === "tester" && stageId === "test-plan" && !process.env.AGENT_EXECUTABLE_ROLES) return true;
  return EXECUTABLE_ROLES.includes(role);
}

const ROLE_TOOLS: Record<RoleKey, { tools: string[]; writeAccess: boolean }> = {
  ba: { tools: [], writeAccess: false },
  // BA/SA เป็น plan-only ใน Phase 1–2: orchestrator ส่ง artifact ที่เกี่ยวข้องให้ใน context
  // จึงไม่ให้ file tools เพื่อป้องกันการ scan repository และ workspace อื่น
  sa: { tools: [], writeAccess: false },
  "ux-ui": { tools: [], writeAccess: false },
  backend: { tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"], writeAccess: true },
  frontend: { tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"], writeAccess: true },
  reviewer: { tools: ["Read", "Grep", "Glob", "Bash"], writeAccess: false },
  tester: { tools: ["Read", "Grep", "Glob", "Bash", "Write"], writeAccess: true },
  devops: { tools: ["Read", "Grep", "Glob", "Bash"], writeAccess: false },
};

export async function loadTeamConfig(): Promise<TeamConfig> {
  const parsed = JSON.parse(await readFile(teamConfigPath(), "utf8")) as Partial<TeamConfig>;
  const agents: Record<string, { enabled: boolean }> = {};
  for (const key of ROLE_KEYS) {
    agents[key] = { enabled: parsed.agents?.[key]?.enabled ?? true };
  }
  return {
    agents,
    externalArtifacts: parsed.externalArtifacts ?? {},
  };
}

export async function loadBudgets(): Promise<Record<RoleKey, RoleBudget>> {
  const parsed = JSON.parse(await readFile(tokenBudgetsPath(), "utf8")) as {
    agents?: Record<string, Partial<RoleBudget>>;
  };
  const result = {} as Record<RoleKey, RoleBudget>;
  for (const key of ROLE_KEYS) {
    result[key] = { ...DEFAULT_BUDGET, ...(parsed.agents?.[key] ?? {}) };
  }
  return result;
}

export async function loadRoles(): Promise<{
  profiles: Record<RoleKey, RoleProfile>;
  team: TeamConfig;
}> {
  const [budgets, team] = await Promise.all([loadBudgets(), loadTeamConfig()]);
  const profiles = {} as Record<RoleKey, RoleProfile>;
  for (const key of ROLE_KEYS) {
    profiles[key] = {
      key,
      label: key === "ux-ui" ? "UX/UI" : key.charAt(0).toUpperCase() + key.slice(1),
      model: MODEL_MAP[key],
      tools: ROLE_TOOLS[key].tools,
      writeAccess: ROLE_TOOLS[key].writeAccess,
      budget: budgets[key],
    };
  }
  return { profiles, team };
}

export function isRoleEnabled(team: TeamConfig, role: RoleKey): boolean {
  return team.agents[role]?.enabled ?? true;
}

export function parseRoleList(raw: string | undefined, fallback: RoleKey[]): RoleKey[] {
  if (!raw) return fallback;
  const parts = raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  const invalid = parts.filter((item) => !(ROLE_KEYS as readonly string[]).includes(item));
  if (invalid.length > 0) {
    throw new Error(`unknown role: ${invalid.join(", ")} (ใช้ได้: ${ROLE_KEYS.join(", ")})`);
  }
  return parts as RoleKey[];
}
