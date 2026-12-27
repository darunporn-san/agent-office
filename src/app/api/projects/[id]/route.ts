import { NextResponse } from "next/server";
import { deleteProject, getProject, updateProjectSettings } from "@/lib/projects-repo";
import { NAME_MAX, type ProjectInfo } from "@/data/projects";
import { rejectNonLocal } from "@/lib/local-request";
import { isJsonRequest } from "@/lib/runner";
import { initializeGit, inspectPath, WorkspaceError } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json({ project });
}

export async function PATCH(request: Request, { params }: Context) {
  const denied = rejectNonLocal(request);
  if (denied) return denied;
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const body = isJsonRequest(request) ? await request.json().catch(() => null) : null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > NAME_MAX || !["keep", "refresh", "init", "off"].includes(body.git)) {
    return NextResponse.json({ error: "ตรวจสอบชื่อโปรเจกต์และการตั้งค่า Git" }, { status: 400 });
  }
  try {
    let git: Pick<ProjectInfo, "isGit" | "branch"> | undefined;
    if (body.git === "off") git = { isGit: false, branch: null };
    if (body.git === "refresh" || body.git === "init") {
      const info = await inspectPath(project.path);
      if (info.error || !info.isDirectory) throw new WorkspaceError(info.error || "ไม่พบโฟลเดอร์โปรเจกต์", 409);
      if (!info.gitAvailable) throw new WorkspaceError("ไม่พบ Git ในเครื่อง", 409);
      if (body.git === "init" && !info.isGit) {
        git = await initializeGit(info.resolved);
      } else {
        git = { isGit: info.isGit, branch: info.branch };
      }
    }
    const updated = updateProjectSettings(id, name, git);
    return updated ? NextResponse.json({ project: updated }) : NextResponse.json({ error: "Project not found" }, { status: 404 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof WorkspaceError ? error.message : "บันทึกไม่สำเร็จ" },
      { status: error instanceof WorkspaceError ? error.status : 500 });
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!deleteProject(id)) return NextResponse.json({ error: "project not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
