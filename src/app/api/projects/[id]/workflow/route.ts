import { NextResponse } from "next/server";
import { TASKS, validWorkflow } from "@/data/workflow";
import { rejectNonLocal } from "@/lib/local-request";
import { getProject, getTeamConfig } from "@/lib/projects-repo";
import { getWorkflow, saveWorkflow } from "@/lib/project-workflow";
import { findBaBaseline } from "@/lib/requirement-versions";
import { isJsonRequest } from "@/lib/runner";
import { readRequirement } from "@/lib/workspace";
import { versionedRequirement } from "@/lib/requirement-versions";
import { listRuns } from "@/lib/project-runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const baseline = await findBaBaseline(project, undefined, undefined, getWorkflow(id).qa?.targetBuild);
  const current = await readRequirement(project.path).catch(() => null);
  const inputs = baseline && current?.preview === baseline.content ? Object.keys(baseline.artifacts) : [];
  const version = current?.exists ? (await versionedRequirement(project, current, baseline)).version : undefined;
  const active = (await listRuns(project)).filter(run => run.active).flatMap(run => run.state?.active ?? []).map(stage => stage.name);
  return NextResponse.json({ config: getWorkflow(id), inputs, version, active });
}

export async function PUT(request: Request, context: Context) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  const { id } = await context.params;
  const team = getTeamConfig(id);
  if (!team) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const config: unknown = isJsonRequest(request) ? await request.json().catch(() => null) : null;
  if (!validWorkflow(config)) return NextResponse.json({ error: "Invalid workflow" }, { status: 400 });
  const current = getWorkflow(id);
  const project = getProject(id);
  const active = project ? (await listRuns(project)).filter(run => run.active).flatMap(run => run.state?.active ?? []) : [];
  if (active.some(stage => current.disabled.includes(stage.name) !== config.disabled.includes(stage.name))) {
    return NextResponse.json({ error: "Task กำลังทำงาน" }, { status: 409 });
  }
  if (TASKS.some((node) => !team.enabled[node.agentId] &&
      config.disabled.includes(node.id) !== current.disabled.includes(node.id))) {
    return NextResponse.json({ error: "Agent ถูกล็อก กรุณาตรวจ Configure Team" }, { status: 409 });
  }
  const saved = saveWorkflow(id, config);
  if (!saved) return NextResponse.json({ error: "มีการแก้ไข Workflow แล้ว กรุณาโหลดหน้าใหม่" }, { status: 409 });
  return NextResponse.json(saved);
}
