"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { NAME_MAX, REQUIREMENT_FILE, REQUIREMENT_MAX_BYTES, type ProjectInfo, type RequirementInfo } from "@/data/projects";
import type { ProjectRunIndex } from "@/data/run";

export function Panel({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <header className="panel-head">
        <span className="panel-icon">{icon}</span>
        <h2>{title}</h2>
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function ProjectOverviewPanel({
  project,
  onSaved,
  requirement,
  baDocument,
  agentFolders,
}: {
  project: ProjectInfo;
  onSaved?: (project: ProjectInfo) => void;
  requirement: RequirementInfo | null;
  baDocument?: string;
  agentFolders?: ProjectRunIndex["projectAgentFolders"];
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [git, setGit] = useState("keep");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, git }),
      });
      const data = await response.json();
      if (!response.ok || !data.project) throw new Error(data.error || "บันทึกไม่สำเร็จ");
      onSaved?.(data.project);
      setEditing(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel icon="❖" title="PROJECT OVERVIEW">
      {editing ? (
        <form className="overview" onSubmit={event => { event.preventDefault(); void save(); }}>
          <label>ชื่อโปรเจกต์
            <input className="intake-text" style={{ display: "block", width: "100%", margin: "6px 0" }}
              value={name} maxLength={NAME_MAX} required disabled={saving}
              onChange={event => setName(event.target.value)} />
          </label>
          <label>Git
            <select className="intake-text" style={{ display: "block", width: "100%", margin: "6px 0" }}
              value={git} disabled={saving} onChange={event => setGit(event.target.value)}>
              <option value="keep">คงการตั้งค่าเดิม</option>
              <option value="refresh">ตรวจสอบ Repository และ Branch</option>
              {!project.isGit && <option value="init">เปิดใช้ Git และสร้าง Repository หากยังไม่มี</option>}
              <option value="off">ปิดการแสดง Git ในโปรเจกต์</option>
            </select>
          </label>
          {git === "init" && <p className="office-note">สร้าง .git ในโฟลเดอร์โปรเจกต์หากยังไม่มี Repository</p>}
          {git === "off" && <p className="office-note">เก็บไฟล์ .git และประวัติเดิมไว้</p>}
          {error && <p className="run-error" role="alert">{error}</p>}
          <div className="intake-buttons">
            <button type="submit" className="mini-btn green" disabled={saving || !name.trim()}>บันทึก</button>
            <button type="button" className="mini-btn" disabled={saving} onClick={() => setEditing(false)}>ยกเลิก</button>
          </div>
        </form>
      ) : (
        <button type="button" className="mini-btn" onClick={() => {
          setName(project.name);
          setGit("keep");
          setError("");
          setEditing(true);
        }}>แก้ไขชื่อและ Git</button>
      )}
      <dl className="overview">
        <dt>Location</dt>
        <dd className="link" title={project.path}>{project.path || "—"}</dd>
        {!!agentFolders?.length && (
          <>
            <dt>Agent folders</dt>
            <dd>
              <ul className="agent-output-folders">
                {agentFolders.map((folder) => (
                  <li key={folder.path}><strong>{folder.role}</strong><code className="link">{folder.path}/</code></li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>Git</dt>
        <dd>
          {project.isGit ? (
            <span className="green-text">⑂ {project.branch ?? "repository (no commits yet)"}</span>
          ) : (
            <span className="muted">ไม่ได้เปิดใช้ Git</span>
          )}
        </dd>
        <dt>Requirement</dt>
        <dd>
          {requirement?.exists ? (
            <span className="green-text">▤ {requirement.file}</span>
          ) : (
            <span className="muted">{requirement ? "Not added yet" : "—"}</span>
          )}
        </dd>
        {baDocument && !agentFolders?.some((folder) => folder.role === "BA") && (
          <>
            <dt>BA Output</dt>
            <dd className="link" title={baDocument}>{baDocument}</dd>
          </>
        )}
        <dt>Created</dt>
        <dd>{new Date(project.createdAt).toLocaleString()}</dd>
      </dl>
    </Panel>
  );
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function RequirementIntakePanel({
  projectId,
  requirement,
  loadError,
  onSaved,
}: {
  projectId: string;
  requirement: RequirementInfo | null;
  loadError: string | null;
  onSaved: (info: RequirementInfo) => void;
}) {
  const [staged, setStaged] = useState<{ content: string; source: string } | null>(null);
  const [inputMode, setInputMode] = useState<"upload" | "paste" | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputAreaId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const fileReadId = useRef(0);

  function toggleInput(mode: "upload" | "paste") {
    fileReadId.current += 1;
    setDragging(false);
    setError(null);
    setInputMode((current) => current === mode ? null : mode);
  }

  function resetInput() {
    fileReadId.current += 1;
    setInputMode(null);
    setStaged(null);
    setPasteText("");
    setDragging(false);
    setError(null);
  }

  async function stageFile(file: File) {
    if (saving) return;
    const readId = ++fileReadId.current;
    setStaged(null);
    setError(null);
    if (file.size > REQUIREMENT_MAX_BYTES) {
      setError(`${file.name} is larger than ${REQUIREMENT_MAX_BYTES / 1000} KB`);
      return;
    }
    try {
      const text = await file.text();
      if (readId !== fileReadId.current) return;
      if (!text.trim() || text.includes("\0")) {
        setError(`${file.name} is empty or is not a text file`);
        return;
      }
      setStaged({ content: text, source: file.name });
    } catch {
      if (readId === fileReadId.current) setError(`Could not read ${file.name}`);
    }
  }

  async function save(content: string) {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/requirement`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `Could not save requirement (HTTP ${response.status})`);
      }
      const data = (await response.json()) as { requirement: RequirementInfo };
      onSaved(data.requirement);
      resetInput();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const pending = inputMode === "upload"
    ? staged
    : inputMode === "paste" && pasteText.trim()
      ? { content: pasteText, source: "pasted text" }
      : null;

  return (
    <Panel icon="▤" title="REQUIREMENTS">
      <input
        ref={fileInput}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void stageFile(file);
        }}
      />
      <div className="intake-buttons">
        <button
          type="button"
          className={inputMode === "upload" ? "mini-btn cyan" : "mini-btn"}
          aria-expanded={inputMode === "upload"}
          aria-controls={inputAreaId}
          disabled={saving}
          onClick={() => toggleInput("upload")}
        >
          ⤒ Upload File
        </button>
        <button
          type="button"
          className={inputMode === "paste" ? "mini-btn cyan" : "mini-btn"}
          aria-expanded={inputMode === "paste"}
          aria-controls={inputAreaId}
          disabled={saving}
          onClick={() => toggleInput("paste")}
        >
          ▤ Paste Text
        </button>
      </div>

      <div id={inputAreaId} className="intake-input" hidden={inputMode === null}>
        {inputMode === "paste" && (
          <textarea
            className="intake-text"
            rows={5}
            value={pasteText}
            aria-label="Requirement text"
            disabled={saving}
            onChange={(event) => setPasteText(event.target.value)}
            placeholder="Paste the requirement here..."
          />
        )}
        {inputMode === "upload" && (
          <button
            type="button"
            className={`dropzone${dragging ? " dragging" : ""}`}
            disabled={saving}
            onClick={() => fileInput.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              if (!saving) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files?.[0];
              if (file) void stageFile(file);
            }}
          >
            <span className="drop-icon" aria-hidden="true">☁</span>
            <span>Drag &amp; drop a file here, or click to upload</span>
            <span>(.md, .markdown, .txt)</span>
          </button>
        )}
      </div>

      {pending && (
        <div className="intake-confirm">
          <span>
            {pending.source} · {formatBytes(new TextEncoder().encode(pending.content).length)}
            {requirement?.exists && <b> — replaces the current {requirement.file}</b>}
          </span>
          <div>
            <button type="button" className="mini-btn green" disabled={saving} onClick={() => void save(pending.content)}>
              {saving ? "Saving..." : `Save as ${REQUIREMENT_FILE}`}
            </button>
            <button type="button" className="mini-btn" disabled={saving} onClick={resetInput}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {(error || (!requirement && loadError)) && (
        <div className="run-error" role="alert">{error || loadError}</div>
      )}

      <div className="pasted">
        <div className="pasted-head">
          <span>▤ {requirement?.exists ? requirement.file : "Requirement"}{requirement?.version ? ` · v${requirement.version}` : ""}</span>
          {requirement?.exists && (
            <span className="muted">
              {requirement.lines} lines · {formatBytes(requirement.bytes)}
            </span>
          )}
        </div>
        {requirement?.exists ? (
          <div
            key={requirement.updatedAt ?? requirement.file}
            className="intake-preview"
            role="region"
            aria-label={requirement.file}
            tabIndex={0}
          >
            {requirement.preview}
          </div>
        ) : (
          <p>
            {requirement
              ? "Upload or paste a requirement to start. It is saved into the project folder."
              : loadError ? "Could not verify the requirement file." : "Checking..."}
          </p>
        )}
      </div>
    </Panel>
  );
}

export function RequirementHistory({ projectId, requirement }: { projectId: string; requirement: RequirementInfo | null }) {
  return (
    <Panel icon="⑂" title="Requirement Control">
      {requirement?.versions?.length ? (
        <div className="requirement-versions">
          <strong>Versions ({requirement.versions.length})</strong>
          <ul>
            {requirement.versions.map((entry) => (
              <li key={entry.version}>
                <a href={`/api/projects/${encodeURIComponent(projectId)}/requirement?version=${entry.version}`} target="_blank" rel="noreferrer">
                  v{entry.version}{entry.version === requirement.version ? " · ล่าสุด" : ""}
                </a>
                <time dateTime={new Date(entry.savedAt).toISOString()}>{new Date(entry.savedAt).toLocaleString("th-TH")}</time>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="office-note">ยังไม่มีประวัติเวอร์ชัน</p>
      )}
    </Panel>
  );
}
