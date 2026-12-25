import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { modelLabel } from "@/config/agents";
import { TEAM } from "@/lib/team";
import type { TeamMember } from "@/data/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let enabled: Record<string, { enabled: boolean }> = {};
  try {
    const raw = await readFile(path.join(process.cwd(), "agent-config", "team.json"), "utf8");
    enabled = (JSON.parse(raw) as { agents?: Record<string, { enabled: boolean }> }).agents ?? {};
  } catch {
    enabled = {};
  }

  const members: TeamMember[] = TEAM.filter(
    (member) => enabled[member.key]?.enabled ?? true,
  ).map(({ key, role, name, color }) => ({ role, name, color, model: modelLabel(key), enabled: true }));

  return NextResponse.json({ members });
}
