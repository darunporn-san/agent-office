import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { agents as MODEL_MAP, modelLabel } from "@/config/agents";
import type { TeamMember } from "@/data/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEAM: Array<Omit<TeamMember, "model" | "enabled">> = [
  { role: "BA", name: "Atlas", color: "#60a5fa" },
  { role: "SA", name: "Nova", color: "#a78bfa" },
  { role: "UX/UI", name: "Pixel", color: "#f472b6" },
  { role: "Backend", name: "Forge", color: "#fbbf24" },
  { role: "Frontend", name: "Lumen", color: "#34d399" },
  { role: "DevOps", name: "Relay", color: "#22d3ee" },
  { role: "Reviewer", name: "Sage", color: "#fb923c" },
  { role: "Tester", name: "Scout", color: "#a3e635" },
];

export async function GET() {
  let enabled: Record<string, { enabled: boolean }> = {};
  try {
    const raw = await readFile(path.join(process.cwd(), "agent-config", "team.json"), "utf8");
    enabled = (JSON.parse(raw) as { agents?: Record<string, { enabled: boolean }> }).agents ?? {};
  } catch {
    enabled = {};
  }

  const roleKey = (role: string) =>
    role === "UX/UI" ? "ux-ui" : (role.toLowerCase() as keyof typeof MODEL_MAP);
  const members: TeamMember[] = TEAM.filter(
    (member) => enabled[roleKey(member.role)]?.enabled ?? true,
  ).map((member) => ({ ...member, model: modelLabel(roleKey(member.role)), enabled: true }));

  return NextResponse.json({ members });
}
