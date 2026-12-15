import { lstat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { activeOf, type ProjectRunIndex, type RunHistoryEntry } from "@/data/run";
import { baOutputLinks, findBaOutput, hasCompletedBa, listRuns } from "@/lib/project-runs";
import { getProject } from "@/lib/projects-repo";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN } from "@/lib/requirements-markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function historyEntry({ runId, updatedAt, state }: Awaited<ReturnType<typeof listRuns>>[number]): RunHistoryEntry {
  if (!state) return { runId, updatedAt };
  const status = state.error || state.result?.passed === false ? "Failed"
    : state.finished ? "Finished"
      : state.awaitingApproval ? "Waiting for approval" : "Running";
  return {
    runId, updatedAt, status,
    stage: activeOf(state)[0]?.name ?? state.stages?.at(-1)?.name,
  };
}

export async function GET(request: Request) {
  const projectId = new URL(request.url).searchParams.get("projectId");
  const project = projectId === null ? null : getProject(projectId);
  if (projectId !== null && !project) {
    return NextResponse.json({ error: "project not found" }, { status: 404 });
  }

  const runs = await listRuns(project ?? undefined);
  const index: ProjectRunIndex = { runs: runs.map(historyEntry) };
  if (project) {
    if (path.isAbsolute(project.path)) {
      const document = path.join(project.path, BA_REQUIREMENTS_MARKDOWN);
      if ((await lstat(document).catch(() => null))?.isFile()) index.projectBaDocument = document;
    }
    for (const run of runs) {
      if (!hasCompletedBa(run.state)) continue;
      const output = await findBaOutput(run.runId, BA_REQUIREMENTS_MARKDOWN) ?? await findBaOutput(run.runId, BA_REQUIREMENTS_JSON);
      if (output) {
        index.latestBaOutput = baOutputLinks(run.runId, project.id);
        break;
      }
    }
  }
  return NextResponse.json(index);
}
