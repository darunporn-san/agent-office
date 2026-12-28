import { randomUUID } from "node:crypto";
import { agents, type BaModel } from "@/config/agents";
import type { ProjectArtKind, ProjectInfo, ProjectStatus } from "@/data/projects";
import { getDb } from "./db";
import { defaultTeamEnabled, normalizeTeamEnabled, validSavedTeam, type TeamEnabled } from "./team";

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  stage: string;
  agents: string;
  art: ProjectArtKind;
  path: string;
  is_git: number;
  branch: string | null;
  requirement_file: string | null;
  created_at: number;
}

const ART_KINDS: ProjectArtKind[] = ["cart", "calendar", "coins", "chart", "generic"];

function toProject(row: ProjectRow): ProjectInfo {
  let agents: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.agents);
    if (Array.isArray(parsed)) agents = parsed.filter((item): item is string => typeof item === "string");
  } catch {
    agents = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    stage: row.stage,
    agents,
    art: row.art,
    path: row.path,
    isGit: row.is_git === 1,
    branch: row.branch,
    requirementFile: row.requirement_file,
    createdAt: row.created_at,
  };
}

const COLUMNS =
  "id, name, description, status, stage, agents, art, path, is_git, branch, requirement_file, created_at";

export function listProjects(): ProjectInfo[] {
  const rows = getDb()
    .prepare(`SELECT ${COLUMNS} FROM projects ORDER BY created_at ASC, rowid ASC`)
    .all() as unknown as ProjectRow[];
  return rows.map(toProject);
}

export function getProject(id: string): ProjectInfo | null {
  const row = getDb().prepare(`SELECT ${COLUMNS} FROM projects WHERE id = ?`).get(id) as unknown as
    | ProjectRow
    | undefined;
  return row ? toProject(row) : null;
}

export function updateProjectSettings(id: string, name: string, git?: Pick<ProjectInfo, "isGit" | "branch">) {
  const db = getDb();
  if (git) {
    db.prepare("UPDATE projects SET name = ?, is_git = ?, branch = ? WHERE id = ?")
      .run(name, git.isGit ? 1 : 0, git.branch, id);
  } else {
    db.prepare("UPDATE projects SET name = ? WHERE id = ?").run(name, id);
  }
  return getProject(id);
}

export interface NewProject {
  name: string;
  description: string;
  path: string;
  isGit: boolean;
  branch: string | null;
  requirementFile: string | null;
}

export function createProject(input: NewProject): ProjectInfo {
  const db = getDb();
  const id = randomUUID().slice(0, 8);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM projects").get() as unknown as { n: number };
  const art = ART_KINDS[n % ART_KINDS.length] ?? "generic";
  db.prepare(
    `INSERT INTO projects (id, name, description, art, path, is_git, branch, requirement_file, team, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.description,
    art,
    input.path,
    input.isGit ? 1 : 0,
    input.branch,
    input.requirementFile,
    JSON.stringify(defaultTeamEnabled()),
    Date.now(),
  );
  const created = getProject(id);
  if (!created) throw new Error("project was not saved");
  return created;
}

export function findProjectByPath(resolvedPath: string): ProjectInfo | null {
  const wanted = pathKey(resolvedPath);
  return listProjects().find((project) => project.path && pathKey(project.path) === wanted) ?? null;
}

export function pathKey(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, "");
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

export function setRequirementFile(id: string, file: string | null) {
  getDb().prepare("UPDATE projects SET requirement_file = ? WHERE id = ?").run(file, id);
}

export function deleteProject(id: string): boolean {
  const result = getDb().prepare("DELETE FROM projects WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}

export function getTeamConfig(id: string): { enabled: TeamEnabled; baModel: BaModel } | null {
  const row = getDb().prepare("SELECT team FROM projects WHERE id = ?").get(id) as unknown as
    | { team: string }
    | undefined;
  if (!row) return null;
  let enabled: TeamEnabled;
  try {
    enabled = normalizeTeamEnabled(JSON.parse(row.team));
  } catch {
    enabled = defaultTeamEnabled();
  }
  return { enabled, baModel: agents.ba };
}

export function hasValidTeamConfig(id: string): boolean {
  const row = getDb().prepare("SELECT team FROM projects WHERE id = ?").get(id) as unknown as { team: string } | undefined;
  return !!row && validSavedTeam(row.team);
}

export function setTeamConfig(id: string, enabled: TeamEnabled) {
  const row = getDb()
    .prepare("UPDATE projects SET team = ?, ba_model = ? WHERE id = ? RETURNING ba_model")
    .get(JSON.stringify(enabled), agents.ba, id) as { ba_model: string } | undefined;
  return row && agents.ba;
}
