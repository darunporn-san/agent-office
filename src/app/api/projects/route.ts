import { NextResponse } from "next/server";
import { DESCRIPTION_MAX, NAME_MAX } from "@/data/projects";
import { rejectNonLocal } from "@/lib/local-request";
import { createProject, listProjects } from "@/lib/projects-repo";
import { isJsonRequest } from "@/lib/runner";
import { WorkspaceError, prepareWorkspace } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ projects: listProjects() });
}

interface CreateBody {
  name?: unknown;
  description?: unknown;
  path?: unknown;
  initGit?: unknown;
  requirement?: { content?: unknown; replace?: unknown } | null;
}

export async function POST(request: Request) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }

  const body = (await request.json().catch(() => null)) as CreateBody | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const folder = typeof body?.path === "string" ? body.path : "";

  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  if (name.length > NAME_MAX) {
    return NextResponse.json({ error: `name must be at most ${NAME_MAX} characters` }, { status: 400 });
  }
  if (description.length > DESCRIPTION_MAX) {
    return NextResponse.json({ error: `description must be at most ${DESCRIPTION_MAX} characters` }, { status: 400 });
  }
  if (!folder.trim()) return NextResponse.json({ error: "project folder is required" }, { status: 400 });

  try {
    const workspace = await prepareWorkspace({
      path: folder,
      initGit: body?.initGit === true,
      requirement:
        body?.requirement && typeof body.requirement.content === "string"
          ? { content: body.requirement.content, replace: body.requirement.replace === true }
          : null,
    });
    const project = createProject({ name, description, ...workspace });
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    if (error instanceof WorkspaceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
