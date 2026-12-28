import { modelLabel, BA_MODELS, type BaModel } from "@/config/agents";
import type { TeamRole } from "@/data/projects";

export const TEAM = [
  { key: "ba", role: "BA", name: "Atlas", color: "#60a5fa" },
  { key: "sa", role: "SA", name: "Nova", color: "#a78bfa" },
  { key: "ux-ui", role: "UX/UI", name: "Pixel", color: "#f472b6" },
  { key: "backend", role: "Backend", name: "Forge", color: "#fbbf24" },
  { key: "frontend", role: "Frontend", name: "Lumen", color: "#34d399" },
  { key: "devops", role: "DevOps", name: "Relay", color: "#22d3ee" },
  { key: "reviewer", role: "Reviewer", name: "Sage", color: "#fb923c" },
  { key: "tester", role: "Tester", name: "Scout", color: "#a3e635" },
] as const;

export type TeamEnabled = Record<string, boolean>;

export function defaultTeamEnabled(): TeamEnabled {
  return Object.fromEntries(TEAM.map((member) => [member.key, true]));
}

export function normalizeTeamEnabled(raw: unknown): TeamEnabled {
  const base = defaultTeamEnabled();
  if (raw && typeof raw === "object") {
    for (const member of TEAM) {
      const value = (raw as Record<string, unknown>)[member.key];
      if (typeof value === "boolean") base[member.key] = value;
    }
  }
  return base;
}

export function teamRoles(enabled: TeamEnabled, baModel: BaModel): TeamRole[] {
  return TEAM.map((member) => ({
    ...member,
    model: member.key === "ba" ? BA_MODELS[baModel] : modelLabel(member.key),
    enabled: enabled[member.key] ?? true,
  }));
}

// Runtime validation for stored team data. normalizeTeamEnabled repairs data for display;
// it must not be used to decide whether a run may start.
export function validSavedTeam(json: string): boolean {
  try {
    const raw: unknown = JSON.parse(json);
    return !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.entries(raw).every(([key, value]) =>
      TEAM.some(member => member.key === key) && typeof value === "boolean");
  } catch {
    return false;
  }
}
