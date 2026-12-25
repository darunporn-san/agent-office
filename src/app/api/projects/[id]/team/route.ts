import { NextResponse } from "next/server";
import { agents, type BaModel } from "@/config/agents";
import { getTeamConfig, setTeamConfig } from "@/lib/projects-repo";
import { isJsonRequest } from "@/lib/runner";
import { TEAM, teamRoles, type TeamEnabled } from "@/lib/team";
import { isExecutableInPhase, isRoleEnabled, loadTeamConfig } from "../../../../../../orchestrator/config";
import { ROLE_KEYS } from "../../../../../../orchestrator/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

async function payload(enabled: TeamEnabled, baModel: BaModel) {
  const globalTeam = await loadTeamConfig();
  const roles = teamRoles(enabled, baModel).map((member) => {
    const key = ROLE_KEYS.find((role) => role === member.key);
    const allowed = key && isRoleEnabled(globalTeam, key);
    return {
      ...member,
      available: !!allowed && isExecutableInPhase(key, "test-plan"),
      canExecuteTests: key === "tester" && !!allowed && isExecutableInPhase(key),
    };
  });
  return { baModel, roles, members: roles.filter((role) => role.enabled).map((role) => ({ ...role, enabled: true })) };
}

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const team = getTeamConfig(id);
  if (!team) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json(await payload(team.enabled, team.baModel));
}

export async function PUT(request: Request, { params }: Context) {
  const { id } = await params;
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as { enabled?: unknown; baModel?: unknown } | null;
  const team = getTeamConfig(id);
  if (!team) return NextResponse.json({ error: "project not found" }, { status: 404 });

  const baModel = body?.baModel;
  if (baModel !== undefined && baModel !== agents.ba) {
    return NextResponse.json({ error: "invalid BA model" }, { status: 400 });
  }
  const raw = body?.enabled;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "enabled must be an object of role → true/false" }, { status: 400 });
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!TEAM.some((member) => member.key === key) || typeof value !== "boolean") {
      return NextResponse.json({ error: `invalid team entry: ${key}` }, { status: 400 });
    }
  }

  const merged = { ...team.enabled, ...raw };
  if (!Object.values(merged).some(Boolean)) {
    return NextResponse.json({ error: "at least one agent must be enabled" }, { status: 400 });
  }
  const savedModel = setTeamConfig(id, merged);
  if (!savedModel) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json(await payload(merged, savedModel));
}
