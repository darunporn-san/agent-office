import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function dbPath(): string {
  return process.env.AGENT_DB_PATH
    ? path.resolve(process.env.AGENT_DB_PATH)
    : path.resolve(process.cwd(), "data", "agent-office.db");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'draft'
              CHECK (status IN ('running', 'approval', 'completed', 'draft')),
  stage       TEXT NOT NULL DEFAULT 'Requirement',
  agents      TEXT NOT NULL DEFAULT '[]',
  art         TEXT NOT NULL DEFAULT 'generic',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects (status);
CREATE TABLE IF NOT EXISTS project_run_launches (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  pid INTEGER,
  started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS project_requirement_versions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, version)
);
`;

const ADDED_COLUMNS: Array<[string, string]> = [
  ["path", "TEXT NOT NULL DEFAULT ''"],
  ["is_git", "INTEGER NOT NULL DEFAULT 0"],
  ["branch", "TEXT"],
  ["requirement_file", "TEXT"],
  ["team", "TEXT NOT NULL DEFAULT '{}'"],
  ["workflow", "TEXT"],
  ["ba_model", "TEXT NOT NULL DEFAULT 'chatgpt:gpt-6.2-sol'"],
];

function migrate(db: DatabaseSync) {
  const existing = new Set(
    (db.prepare("PRAGMA table_info(projects)").all() as unknown as Array<{ name: string }>).map((column) => column.name),
  );
  for (const [name, definition] of ADDED_COLUMNS) {
    if (!existing.has(name)) db.exec(`ALTER TABLE projects ADD COLUMN ${name} ${definition};`);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_path ON projects (path) WHERE path <> '';");
}

const globalForDb = globalThis as unknown as { __agentOfficeDb?: DatabaseSync };
let schemaReady = false;

export function getDb(): DatabaseSync {
  if (!globalForDb.__agentOfficeDb) {
    const file = dbPath();
    mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    globalForDb.__agentOfficeDb = db;
  }
  const db = globalForDb.__agentOfficeDb;
  if (!schemaReady) {
    db.exec("PRAGMA busy_timeout = 3000;");
    db.exec(SCHEMA);
    migrate(db);
    schemaReady = true;
  }
  return db;
}
