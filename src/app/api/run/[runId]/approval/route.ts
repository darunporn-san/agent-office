import { readFile, writeFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { runMatchesProject } from "@/lib/project-runs";
import { getProject } from "@/lib/projects-repo";
import { RUN_ID_PATTERN, approvalFile, isJsonRequest, stateFile } from "@/lib/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!RUN_ID_PATTERN.test(runId)) {
    return NextResponse.json({ error: "invalid run id" }, { status: 400 });
  }
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type ต้องเป็น application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as { decision?: unknown } | null;
  const decision = body?.decision;
  if (decision !== "approve" && decision !== "reject") {
    return NextResponse.json({ error: "decision ต้องเป็น approve หรือ reject" }, { status: 400 });
  }

  const projectId = new URL(request.url).searchParams.get("projectId");
  const project = projectId === null ? null : getProject(projectId);
  if (projectId !== null && !project) {
    return NextResponse.json({ error: "project not found" }, { status: 404 });
  }

  let awaiting = false;
  try {
    const state = JSON.parse(await readFile(stateFile(runId), "utf8"));
    if (project && !(await runMatchesProject(runId, state, project))) {
      return NextResponse.json({ error: "run not found in this project" }, { status: 404 });
    }
    awaiting = state.awaitingApproval === true && state.finished !== true;
  } catch {
    awaiting = false;
  }
  if (!awaiting) {
    return NextResponse.json({ error: "รอบนี้ไม่ได้รออนุมัติอยู่" }, { status: 409 });
  }

  try {
    await writeFile(
      approvalFile(runId),
      JSON.stringify({ decision, at: new Date().toISOString() }),
      { flag: "wx" },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return NextResponse.json({ error: "ตัดสินใจไปแล้ว" }, { status: 409 });
    }
    throw error;
  }

  return NextResponse.json({ ok: true, decision });
}
