import { NextResponse } from "next/server";
import { deleteProject, getProject } from "@/lib/projects-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json({ project });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!deleteProject(id)) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
