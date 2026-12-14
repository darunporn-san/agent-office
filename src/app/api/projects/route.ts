import { NextResponse } from "next/server";
import { DESCRIPTION_MAX, NAME_MAX } from "@/data/projects";
import { isJsonRequest } from "@/lib/runner";
import { createProject, listProjects } from "@/lib/projects-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ projects: listProjects() });
}

export async function POST(request: Request) {
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as { name?: unknown; description?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";

  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  if (name.length > NAME_MAX) {
    return NextResponse.json({ error: `name must be at most ${NAME_MAX} characters` }, { status: 400 });
  }
  if (description.length > DESCRIPTION_MAX) {
    return NextResponse.json({ error: `description must be at most ${DESCRIPTION_MAX} characters` }, { status: 400 });
  }

  return NextResponse.json({ project: createProject(name, description) }, { status: 201 });
}
