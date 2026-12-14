import { NextResponse } from "next/server";
import { REQUIREMENT_FILE } from "@/data/projects";
import { rejectNonLocal } from "@/lib/local-request";
import { getProject, setRequirementFile } from "@/lib/projects-repo";
import { isJsonRequest } from "@/lib/runner";
import { WorkspaceError, readRequirement, writeRequirement } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json({ requirement: await readRequirement(project.path) });
}

export async function PUT(request: Request, { params }: Context) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
  try {
    await writeRequirement(project.path, body?.content as string);
    setRequirementFile(id, REQUIREMENT_FILE);
    return NextResponse.json({ requirement: await readRequirement(project.path) });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
