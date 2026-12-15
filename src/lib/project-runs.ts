import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { REQUIREMENT_FILE, type ProjectInfo } from "@/data/projects";
import type { BaOutput, RunState } from "@/data/run";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN } from "./requirements-markdown";
import { RUN_ID_PATTERN, runDir, runsRoot, stateFile } from "./runner";

export async function listRuns(project?: ProjectInfo) {
  let names: string[];
  try {
    names = await readdir(runsRoot());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const runs: Array<{ runId: string; updatedAt: number; active: boolean; state?: RunState }> = [];
  for (const name of names) {
    if (!RUN_ID_PATTERN.test(name)) continue;
    try {
      const file = stateFile(name);
      let state: RunState | undefined;
      if (project) {
        state = JSON.parse(await readFile(file, "utf8")) as RunState;
        if (!(await runMatchesProject(name, state, project))) continue;
      }
      runs.push({
        runId: name,
        updatedAt: (await stat(file)).mtimeMs,
        active: state?.finished === false && !state.error,
        state,
      });
    } catch {
      // An incomplete run directory has no readable state yet.
    }
  }
  return runs.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function hasCompletedBa(state: RunState | undefined): boolean {
  return state?.stages?.some((stage) => stage.role === "BA" && stage.status === "completed") ?? false;
}

export async function findBaOutput(runId: string, name: typeof BA_REQUIREMENTS_JSON | typeof BA_REQUIREMENTS_MARKDOWN): Promise<string | null> {
  try {
    const base = await realpath(runDir(runId));
    const file = path.join(base, ".agent-office", "artifacts", name);
    const resolved = await realpath(file);
    return path.relative(file, resolved) === "" && (await stat(resolved)).isFile() ? resolved : null;
  } catch {
    return null;
  }
}

export function baOutputLinks(runId: string, projectId: string): BaOutput {
  const url = `/api/run/${runId}?${new URLSearchParams({ projectId, artifact: BA_REQUIREMENTS_MARKDOWN })}`;
  return { runId, file: BA_REQUIREMENTS_MARKDOWN, url, downloadUrl: `${url}&download=1` };
}

export async function runMatchesProject(runId: string, state: unknown, project: ProjectInfo): Promise<boolean> {
  if (!path.isAbsolute(project.path) || !state || typeof state !== "object" || !("requirementPath" in state)) {
    return false;
  }
  const expected = path.join(project.path, project.requirementFile || REQUIREMENT_FILE);
  const matches = (source: unknown) =>
    typeof source === "string" && path.isAbsolute(source) && path.relative(expected, source) === "";
  if (!matches(state.requirementPath)) return false;

  // A reused run ID can still have state from an earlier requirement.
  try {
    const raw = await readFile(path.join(path.dirname(stateFile(runId)), "requirement-meta.json"), "utf8");
    const meta = JSON.parse(raw);
    return matches(meta?.requirementPath);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}
