import { NextResponse } from "next/server";
import { REQUIREMENT_FILE } from "@/data/projects";
import { rejectNonLocal } from "@/lib/local-request";
import { getProject, setRequirementFile } from "@/lib/projects-repo";
import { getRequirementVersion, versionedRequirement, withRequirementLock } from "@/lib/requirement-versions";
import { isJsonRequest } from "@/lib/runner";
import { WorkspaceError, readRequirement, validateRequirementContent, writeRequirement } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });
  const version = new URL(request.url).searchParams.get("version");
  if (version !== null) {
    const number = Number(version);
    if (!/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(number)) {
      return NextResponse.json({ error: "invalid requirement version" }, { status: 400 });
    }
    const archived = getRequirementVersion(id, number);
    if (!archived) return NextResponse.json({ error: "requirement version not found" }, { status: 404 });
    return new NextResponse(archived.content, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }
  const requirement = await withRequirementLock(id, async () =>
    versionedRequirement(project, await readRequirement(project.path)),
  );
  return NextResponse.json({ requirement });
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
    const content = validateRequirementContent(body?.content);
    const requirement = await withRequirementLock(id, async () => {
      const before = await versionedRequirement(project, await readRequirement(project.path));
      if (before.preview === content) return before;
      await writeRequirement(project.path, content);
      setRequirementFile(id, REQUIREMENT_FILE);
      return versionedRequirement(project, await readRequirement(project.path));
    });
    return NextResponse.json({ requirement });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
