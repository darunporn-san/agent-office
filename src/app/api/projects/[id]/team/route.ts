import { NextResponse } from "next/server";
import { getProject, getTeamEnabled, setTeamEnabled } from "@/lib/projects-repo";
import { isJsonRequest } from "@/lib/runner";
import { TEAM, normalizeTeamEnabled, teamRoles } from "@/lib/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function payload(enabled: ReturnType<typeof normalizeTeamEnabled>) {
  const roles = teamRoles(enabled);
  return { roles, members: roles.filter((role) => role.enabled).map((role) => ({ ...role, enabled: true })) };
}

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const enabled = getTeamEnabled(id);
  if (!enabled) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json(payload(enabled));
}

export async function PUT(request: Request, { params }: Context) {
  const { id } = await params;
  if (!getProject(id)) return NextResponse.json({ error: "project not found" }, { status: 404 });
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  const raw = body?.enabled;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "enabled must be an object of role → true/false" }, { status: 400 });
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!TEAM.some((member) => member.key === key) || typeof value !== "boolean") {
      return NextResponse.json({ error: `invalid team entry: ${key}` }, { status: 400 });
    }
  }

  const merged = normalizeTeamEnabled({ ...getTeamEnabled(id), ...raw });
  if (!Object.values(merged).some(Boolean)) {
    return NextResponse.json({ error: "at least one agent must be enabled" }, { status: 400 });
  }
  setTeamEnabled(id, merged);
  return NextResponse.json(payload(merged));
}
