import { NextResponse } from "next/server";
import { rejectNonLocal } from "@/lib/local-request";
import { getProject } from "@/lib/projects-repo";
import { readinessSnapshot } from "@/lib/readiness-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = rejectNonLocal(request);
  if (denied) return denied;
  const { id } = await params;
  try {
    const project = getProject(id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404, headers });
    const result = await readinessSnapshot(project).catch(error => {
      if (error instanceof Error && error.message === "Snapshot changed") return readinessSnapshot(project);
      throw error;
    });
    return NextResponse.json(result, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = message === "Snapshot changed" || message === "Project unavailable" ? "SNAPSHOT_CHANGED" :
      message.includes("workflow") || error instanceof SyntaxError ? "INVALID_WORKFLOW" : "READINESS_FAILED";
    return NextResponse.json({ error: "Readiness validation failed", code,
      suggestedAction: code === "INVALID_WORKFLOW" ? "Review Workflow Configuration" : "Refresh Readiness" },
      { status: 409, headers });
  }
}
