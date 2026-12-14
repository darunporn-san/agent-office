"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DESCRIPTION_MAX, NAME_MAX, statusMeta, type ProjectInfo, type ProjectStatus } from "@/data/projects";
import { ProjectArt, ProjectHero } from "./ProjectArt";
import { TopBar } from "./TopBar";

type Filter = "all" | ProjectStatus;
type View = "grid" | "list";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All Projects" },
  { id: "running", label: "Running" },
  { id: "approval", label: "Awaiting Approval" },
  { id: "completed", label: "Completed" },
  { id: "draft", label: "Draft" },
];

const statusIcon: Record<ProjectStatus, string> = {
  running: "▷",
  approval: "◷",
  completed: "✓",
  draft: "✎",
};

async function apiError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `${fallback} (HTTP ${response.status})`;
}

export function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<View>("grid");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/projects", { cache: "no-store" });
      if (!response.ok) throw new Error(await apiError(response, "Could not load projects"));
      const data = (await response.json()) as { projects: ProjectInfo[] };
      setProjects(data.projects);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!confirmId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmId]);

  const count = useMemo(
    () => (status: Filter) =>
      status === "all" ? projects.length : projects.filter((item) => item.status === status).length,
    [projects],
  );

  const visible = projects.filter((item) => {
    if (filter !== "all" && item.status !== filter) return false;
    const needle = query.trim().toLowerCase();
    return !needle || item.name.toLowerCase().includes(needle) || item.description.toLowerCase().includes(needle);
  });

  const pending = projects.find((item) => item.id === confirmId) ?? null;

  async function removeProject(id: string) {
    setDeleting(true);
    try {
      const response = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error(await apiError(response, "Could not delete project"));
      setProjects((current) => current.filter((item) => item.id !== id));
      setError(null);
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setConfirmId(null);
    } finally {
      setDeleting(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, description: description.trim() }),
      });
      if (!response.ok) throw new Error(await apiError(response, "Could not create project"));
      const data = (await response.json()) as { project: ProjectInfo };
      setProjects((current) => [...current, data.project]);
      setName("");
      setDescription("");
      setCreating(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="desktop theme-violet">
      <TopBar active="projects" />

      <div className="pj-layout">
        <aside className="pj-side">
          <div className="pj-hero">
            <ProjectHero />
          </div>

          <div className="pj-side-title">▢ PROJECTS CONSOLE</div>
          <div className="pj-side-item active">
            <span>▸ ▢ Projects</span>
            <b>{projects.length}</b>
          </div>

          <div className="pj-side-title">⛉ STATUS FILTER</div>
          <ul className="pj-filters">
            {FILTERS.map((item) => (
              <li key={item.id}>
                <label>
                  <input type="radio" name="status-filter" checked={filter === item.id} onChange={() => setFilter(item.id)} />
                  <span>{item.label}</span>
                  <b>{count(item.id)}</b>
                </label>
              </li>
            ))}
          </ul>

          <div className="pj-side-title">▤ QUICK COUNTS</div>
          <ul className="pj-quick">
            <li><span>▢ Total Projects</span><b>{projects.length}</b></li>
            <li><span className="c-cyan">▷ Running</span><b>{count("running")}</b></li>
            <li><span className="c-amber">◷ Awaiting Approval</span><b>{count("approval")}</b></li>
            <li><span className="c-green">✓ Completed</span><b>{count("completed")}</b></li>
          </ul>
        </aside>

        <main className="pj-main">
          <header className="pj-head">
            <span className="pj-head-icon">▢</span>
            <div>
              <h1>PROJECTS</h1>
              <p>Manage and monitor your projects.</p>
            </div>
            <button type="button" className="pj-new" onClick={() => setCreating((value) => !value)}>
              {creating ? "✕ Cancel" : "+ New Project"}
            </button>
          </header>

          {creating && (
            <form className="pj-form" onSubmit={submit}>
              <input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Project name"
                maxLength={NAME_MAX}
                aria-label="Project name"
              />
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Short description (optional)"
                maxLength={DESCRIPTION_MAX}
                aria-label="Project description"
              />
              <button type="submit" disabled={!name.trim() || saving}>{saving ? "Saving..." : "Create"}</button>
            </form>
          )}

          <section className="pj-stats">
            <div><i>▤</i><b>{projects.length}</b> Total Projects</div>
            <div><i className="c-cyan">▷</i><b>{count("running")}</b> Running</div>
            <div><i className="c-amber">◷</i><b>{count("approval")}</b> Awaiting Approval</div>
            <div><i className="c-green">✓</i><b>{count("completed")}</b> Completed</div>
          </section>

          <section className="pj-toolbar">
            <label className="pj-search">
              <span>⌕</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects..." aria-label="Search projects" />
            </label>
            <select className="pj-select" value={filter} onChange={(event) => setFilter(event.target.value as Filter)} aria-label="Status filter">
              <option value="all">All Statuses</option>
              {FILTERS.slice(1).map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
            <div className="pj-view">
              <button type="button" className={view === "grid" ? "active" : undefined} onClick={() => setView("grid")} aria-label="Grid view">▦</button>
              <button type="button" className={view === "list" ? "active" : undefined} onClick={() => setView("list")} aria-label="List view">☰</button>
            </div>
          </section>

          {error && <div className="pj-error" role="alert">{error}</div>}

          {loading ? (
            <div className="pj-empty">Loading projects...</div>
          ) : visible.length === 0 ? (
            <div className="pj-empty">
              {projects.length === 0 ? (
                <>
                  <p>No projects yet.</p>
                  <button type="button" className="pj-new" onClick={() => setCreating(true)}>+ Create your first project</button>
                </>
              ) : (
                "No projects match your search or filter."
              )}
            </div>
          ) : (
            <div className={`pj-grid ${view}`}>
              {visible.map((item) => (
                <article className="pj-card" key={item.id}>
                  <ProjectArt kind={item.art} />
                  <div className="pj-card-body">
                    <div className="pj-card-top">
                      <h2>{item.name}</h2>
                      <span className={`pj-status ${item.status}`}>
                        {statusIcon[item.status]} {statusMeta[item.status].label}
                      </span>
                    </div>
                    <p>{item.description}</p>
                    <div className="pj-meta">
                      <div>
                        <small>Current Stage</small>
                        <span>◎ {item.stage}</span>
                      </div>
                      <div>
                        <small>Agents</small>
                        <span>▣ {item.agents.length ? item.agents.join(" · ") : "—"}</span>
                      </div>
                    </div>
                    <div className="pj-actions">
                      {item.status === "approval" && (
                        <Link href={`/projects/${item.id}`} className="pj-btn approve">✓ Review &amp; Approve</Link>
                      )}
                      <button type="button" className="pj-btn danger" onClick={() => setConfirmId(item.id)} aria-label={`Delete ${item.name}`}>
                          ✕ Delete
                        </button>
                      <Link href={`/projects/${item.id}`} className="pj-btn">⇱ Open Project</Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </main>
      </div>

      {pending && (
        <div className="modal-backdrop" onClick={() => setConfirmId(null)}>
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="delete-title">✕ Delete project</h3>
            <p>
              Delete <strong>“{pending.name}”</strong>?
            </p>
            <p className="modal-note">This permanently deletes the project from the database and cannot be undone.</p>
            <div className="modal-actions">
              <button type="button" className="pj-btn" autoFocus onClick={() => setConfirmId(null)}>Cancel</button>
              <button type="button" className="pj-btn danger" disabled={deleting} onClick={() => void removeProject(pending.id)}>{deleting ? "Deleting..." : "Delete"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
