import { NextResponse } from "next/server";
import { rejectNonLocal } from "@/lib/local-request";
import { getProject } from "@/lib/projects-repo";
import { isJsonRequest } from "@/lib/runner";
import { startProjectRun } from "@/lib/start-project-run";
import { WorkspaceError } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  if (!isJsonRequest(request)) return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });

  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });

  try {
    const run = await startProjectRun(project);
    return NextResponse.json(run, { status: run.started ? 202 : 200 });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Could not start project run", error);
    return NextResponse.json({ error: "เริ่ม Orchestrator ไม่สำเร็จ ตรวจสอบว่าติดตั้ง Claude Code แล้ว" }, { status: 500 });
  }
}
