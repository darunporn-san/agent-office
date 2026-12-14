import { randomUUID } from "node:crypto";
import type { ProjectArtKind, ProjectInfo, ProjectStatus } from "@/data/projects";
import { getDb } from "./db";

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  stage: string;
  agents: string;
  art: ProjectArtKind;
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
  };
}

const COLUMNS = "id, name, description, status, stage, agents, art";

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

export function createProject(name: string, description: string): ProjectInfo {
  const db = getDb();
  const id = randomUUID().slice(0, 8);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM projects").get() as unknown as { n: number };
  const art = ART_KINDS[n % ART_KINDS.length] ?? "generic";
  db.prepare("INSERT INTO projects (id, name, description, art, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    name,
    description,
    art,
    Date.now(),
  );
  const created = getProject(id);
  if (!created) throw new Error("project was not saved");
  return created;
}

export function deleteProject(id: string): boolean {
  const result = getDb().prepare("DELETE FROM projects WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}
