import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { agentDocumentsPath, PROJECT_DOCUMENTS_DIR } from "@/data/projects";
import { activeOf, type ProjectRunIndex, type RunHistoryEntry } from "@/data/run";
import { baOutputLinks, findBaOutput, hasCompletedBa, listRuns } from "@/lib/project-runs";
import { getProject } from "@/lib/projects-repo";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN } from "@/lib/requirements-markdown";
import { TEAM } from "@/lib/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function historyEntry({ runId, updatedAt, state }: Awaited<ReturnType<typeof listRuns>>[number]): RunHistoryEntry {
  if (!state) return { runId, updatedAt };
  const status = state.error || state.result?.passed === false ? "Failed"
    : state.finished ? "Finished"
      : state.awaitingApproval ? "Waiting for approval" : "Running";
  return {
    runId, updatedAt, status,
    stage: state.awaitingApproval ? "Requirement Approval" : activeOf(state)[0]?.name ?? state.stages?.at(-1)?.name,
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
      const docs = path.join(project.path, PROJECT_DOCUMENTS_DIR);
      const entries = (await lstat(docs).catch(() => null))?.isDirectory()
        ? await readdir(docs, { withFileTypes: true }).catch(() => [])
        : [];
      const directories = new Set(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
      index.projectAgentFolders = TEAM
        .filter(({ key }) => directories.has(key))
        .map(({ key, role }) => ({ role, path: agentDocumentsPath(key) }));
      const legacyBaDocument = path.join(project.path, BA_REQUIREMENTS_MARKDOWN);
      const baDocument = directories.has("ba")
        ? path.join(project.path, agentDocumentsPath("ba"), BA_REQUIREMENTS_MARKDOWN)
        : legacyBaDocument;
      if ((await lstat(baDocument).catch(() => null))?.isFile()) index.projectBaDocument = baDocument;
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
