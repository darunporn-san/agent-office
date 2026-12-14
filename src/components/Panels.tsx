"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  artifacts,
  chatAgents,
  chatSeed,
  gitChanges,
  gitDiff,
  impactItems,
  knowledgeTabs,
  knowledgeTree,
  requirementDiff,
  requirements,
  requirementVersions,
  tasks,
  testLoop,
  testResults,
  testSummary,
  versionHistory,
} from "@/data/dashboard-mock";
import { REQUIREMENT_FILE, REQUIREMENT_MAX_BYTES, type ProjectInfo, type RequirementInfo } from "@/data/projects";

export function Panel({
  icon,
  title,
  right,
  demo,
  className,
  children,
}: {
  icon: string;
  title: string;
  right?: ReactNode;
  demo?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`panel${className ? ` ${className}` : ""}`}>
      <header className="panel-head">
        <span className="panel-icon">{icon}</span>
        <h2>{title}</h2>
        {demo && <span className="demo-tag">DEMO</span>}
        {right && <div className="panel-right">{right}</div>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

function Tabs({ tabs, active, onChange }: { tabs: string[]; active: string; onChange: (tab: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={tab === active}
          className={tab === active ? "active" : undefined}
          onClick={() => onChange(tab)}
        >
          {tab}
        </button>
      ))}
    </div>
  );
}

const reqStatus = {
  done: { label: "DONE", className: "done" },
  working: { label: "WORKING", className: "working" },
  todo: { label: "TODO", className: "todo" },
} as const;

export function RequirementsPanel() {
  return (
    <Panel
      icon="▤"
      title="Requirements"
      right={
        <>
          <span className="chip green">v3.0 (Latest)</span>
          <button type="button" className="mini-btn">+ Update Requirement</button>
        </>
      }
    >
      <div className="req-body">
        <table className="grid-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Requirement</th>
              <th>Version</th>
              <th>Status</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {requirements.map((row) => (
              <tr key={row.id}>
                <td>{row.id}</td>
                <td>{row.name}</td>
                <td><span className="chip violet">{row.version}</span></td>
                <td><span className={`status-chip ${reqStatus[row.status].className}`}>{reqStatus[row.status].label}</span></td>
                <td className="muted">{row.updated}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="req-actions">
          <button type="button" className="mini-btn">⇄ Compare v2.0 ⇢ v3.0</button>
          <button type="button" className="mini-btn">▥ Impact Analysis</button>
        </div>
      </div>
    </Panel>
  );
}

export function ArtifactsPanel() {
  return (
    <Panel
      icon="❖"
      title={`Artifacts (${artifacts.length})`}
      right={
        <>
          <select className="select compact" defaultValue="feature/req-001-cart" aria-label="Branch">
            <option>feature/req-001-cart</option>
            <option>main</option>
          </select>
          <button type="button" className="mini-btn amber">Checkpoint</button>
          <button type="button" className="mini-btn red">Rollback</button>
        </>
      }
    >
      <table className="grid-table artifacts">
        <thead>
          <tr>
            <th>File</th>
            <th>Description</th>
            <th>Updated</th>
            <th>Size</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {artifacts.map((row) => (
            <tr key={row.file}>
              <td>
                <span className={`file-kind ${row.kind.toLowerCase()}`}>{row.kind}</span> {row.file}
              </td>
              <td className="muted">{row.desc}</td>
              <td className="muted">{row.updated}</td>
              <td className="muted">{row.size}</td>
              <td className="row-actions">◉ ⤓</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export function TaskBoardPanel() {
  return (
    <Panel
      icon="▦"
      title="Task Board"
      right={
        <>
          <button type="button" className="mini-btn cyan">Auto Test &amp; Bug Fix Loop</button>
          <span className="chip green solid">Pass {testSummary.pass}</span>
          <span className="chip red solid">Fail {testSummary.fail}</span>
          <span className="chip blue solid">Retry {testSummary.retry}</span>
        </>
      }
    >
      <div className="kanban">
        <div className="kanban-col">
          <div className="kanban-head">○ To Do ({tasks.todo.length})</div>
          {tasks.todo.map((task) => (
            <label className="task" key={task}>
              <input type="checkbox" disabled /> <span title={task}>{task}</span>
            </label>
          ))}
          <div className="add-task">+ Add Task</div>
        </div>
        <div className="kanban-col progress">
          <div className="kanban-head">◉ In Progress ({tasks.inProgress.length})</div>
          {tasks.inProgress.map((task) => (
            <label className="task" key={task}>
              <input type="checkbox" disabled /> <span title={task}>{task}</span>
            </label>
          ))}
          <div className="add-task">+ Add Task</div>
        </div>
        <div className="kanban-col done">
          <div className="kanban-head">● Done ({tasks.done.length + tasks.doneMore})</div>
          {tasks.done.map((task) => (
            <label className="task done" key={task}>
              <input type="checkbox" checked readOnly /> <span title={task}>{task}</span>
            </label>
          ))}
          <div className="add-task">+{tasks.doneMore} more...</div>
        </div>
      </div>
    </Panel>
  );
}

export function ProjectOverviewPanel({
  project,
  requirement,
}: {
  project: ProjectInfo;
  requirement: RequirementInfo | null;
}) {
  return (
    <Panel icon="❖" title="PROJECT OVERVIEW">
      <dl className="overview">
        <dt>Location</dt>
        <dd className="link" title={project.path}>{project.path || "—"}</dd>
        <dt>Git</dt>
        <dd>
          {project.isGit ? (
            <span className="green-text">⑂ {project.branch ?? "repository (no commits yet)"}</span>
          ) : (
            <span className="muted">Not a git repository</span>
          )}
        </dd>
        <dt>Requirement</dt>
        <dd>
          {requirement?.exists ? (
            <span className="green-text">▤ {requirement.file}</span>
          ) : (
            <span className="muted">{requirement ? "Not added yet" : "Checking..."}</span>
          )}
        </dd>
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
  onSaved,
}: {
  projectId: string;
  requirement: RequirementInfo | null;
  onSaved: (info: RequirementInfo) => void;
}) {
  const [staged, setStaged] = useState<{ content: string; source: string } | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function readFile(file: File) {
    if (file.size > REQUIREMENT_MAX_BYTES) {
      setError(`${file.name} is larger than ${REQUIREMENT_MAX_BYTES / 1000} KB`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      if (!text.trim() || text.includes("\0")) {
        setError(`${file.name} is empty or is not a text file`);
        return;
      }
      setStaged({ content: text, source: file.name });
      setPasting(false);
      setError(null);
    };
    reader.onerror = () => setError(`Could not read ${file.name}`);
    reader.readAsText(file);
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
      setStaged(null);
      setPasting(false);
      setPasteText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const pending = staged ?? (pasting && pasteText.trim() ? { content: pasteText, source: "pasted text" } : null);

  return (
    <Panel icon="▤" title="REQUIREMENT INTAKE">
      <input
        ref={fileInput}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) readFile(file);
        }}
      />
      <div className="intake-buttons">
        <button type="button" className="mini-btn cyan" onClick={() => fileInput.current?.click()}>⤒ Upload File</button>
        <button type="button" className="mini-btn" onClick={() => setPasting((value) => !value)}>▤ Paste Text</button>
      </div>

      {pasting ? (
        <textarea
          className="intake-text"
          rows={5}
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
          placeholder="Paste the requirement here..."
        />
      ) : (
        <div
          className={`dropzone${dragging ? " dragging" : ""}`}
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files?.[0];
            if (file) readFile(file);
          }}
        >
          <div className="drop-icon">☁</div>
          Drag &amp; drop a file here, or click to upload
          <br />
          (.md, .markdown, .txt)
        </div>
      )}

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
            <button
              type="button"
              className="mini-btn"
              disabled={saving}
              onClick={() => {
                setStaged(null);
                setPasteText("");
                setPasting(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <div className="run-error">{error}</div>}

      <div className="pasted">
        <div className="pasted-head">
          <span>▤ {requirement?.exists ? requirement.file : "No requirement yet"}</span>
          {requirement?.exists && (
            <span className="muted">
              {requirement.lines} lines · {formatBytes(requirement.bytes)}
            </span>
          )}
        </div>
        <p className="intake-preview">
          {requirement?.exists
            ? requirement.preview
            : requirement
              ? "Upload or paste a requirement to start. It is saved into the project folder."
              : "Checking..."}
        </p>
      </div>
    </Panel>
  );
}

// ---------- 5 new feature panels ----------

export function VersionControlPanel() {
  const [tab, setTab] = useState("Versions");
  return (
    <Panel icon="⑂" title="Requirement Version Control" demo className="feature">
      <Tabs tabs={["Versions", "Compare", "Impact Analysis", "History"]} active={tab} onChange={setTab} />
      {(tab === "Versions" || tab === "Compare") && (
        <div className="vc-body">
          {tab === "Versions" && (
            <ul className="version-list">
              {requirementVersions.map((version) => (
                <li key={version.version} className={version.label ? "latest" : undefined}>
                  <strong>{version.version}</strong>
                  {version.label && <span className="chip green">{version.label}</span>}
                  <span className="muted">{version.date}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="compare">
            <div className="compare-head">
              <strong>Compare: v2.0 ⇢ v3.0</strong>
              <div>
                <span className="chip green solid">+ Added ({requirementDiff.added})</span>
                <span className="chip amber solid">~ Modified ({requirementDiff.modified})</span>
                <span className="chip red solid">− Removed ({requirementDiff.removed})</span>
              </div>
            </div>
            {requirementDiff.lines.map((line) => (
              <div className={`diff-line ${line.kind}`} key={line.text}>
                {line.kind === "added" ? "+" : line.kind === "modified" ? "~" : "−"} {line.text}
              </div>
            ))}
          </div>
        </div>
      )}
      {tab === "Impact Analysis" && (
        <ul className="plain-list">
          {impactItems.map((item) => (
            <li key={item.area}>
              {item.area}
              <span className={`chip ${item.level === "High" ? "red" : item.level === "Medium" ? "amber" : "green"}`}>{item.level}</span>
            </li>
          ))}
        </ul>
      )}
      {tab === "History" && (
        <ul className="plain-list">
          {versionHistory.map((item) => (
            <li key={item.time}>
              <span className="muted">{item.time}</span> {item.text}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

type ChatMessage = { from: "agent" | "user"; name: string; text: string; time: string };

export function AgentChatPanel() {
  const [target, setTarget] = useState("Frontend");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>(() => chatSeed.map((message) => ({ ...message })));

  function send() {
    const text = draft.trim();
    if (!text) return;
    const time = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hour12: false });
    setMessages((current) => [
      ...current,
      { from: "user", name: "You", text, time },
      { from: "agent", name: target === "All Agents" ? "Team" : target, text: "รับทราบ (demo — ยังไม่ได้ส่งถึง agent จริง)", time },
    ]);
    setDraft("");
  }

  return (
    <Panel icon="✉" title="Agent Chat & Command Center" demo className="feature">
      <div className="chat">
        <ul className="chat-agents">
          {chatAgents.map((agent) => (
            <li key={agent}>
              <button type="button" className={agent === target ? "active" : undefined} onClick={() => setTarget(agent)}>
                {agent}
              </button>
            </li>
          ))}
        </ul>
        <div className="chat-main">
          <div className="chat-title">Agent Chat — {target}</div>
          <div className="chat-log">
            {messages.map((message, index) => (
              <div className={`bubble ${message.from}`} key={index}>
                <span>{message.text}</span>
                <time>{message.time}</time>
              </div>
            ))}
          </div>
          <form
            className="chat-input"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="พิมพ์ข้อความ / สั่งงาน..." />
            <button type="submit" aria-label="Send">➤</button>
          </form>
        </div>
      </div>
    </Panel>
  );
}

export function KnowledgePanel() {
  const tabs = Object.keys(knowledgeTabs);
  const [tab, setTab] = useState("Overview");
  return (
    <Panel icon="◈" title="Project Knowledge & Memory" demo className="feature">
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      <div className="knowledge">
        <ul className="tree">
          {knowledgeTree.map((node) => (
            <li key={node.label} style={{ paddingLeft: node.depth * 12 }}>
              {node.depth === 0 ? "▾ " : "▤ "}
              {node.label}
              {node.count && <span className="muted"> ({node.count})</span>}
            </li>
          ))}
        </ul>
        <div className="rules-card">
          <div className="rules-title">{tab === "Overview" ? "Business Rules — Cart" : tab}</div>
          <ul>
            {knowledgeTabs[tab]?.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}

export function TestLoopPanel() {
  return (
    <Panel icon="⟳" title="Automated Test & Bug Fix Loop" demo className="feature">
      <div className="loop-flow">
        {testLoop.map((step, index) => (
          <div className="loop-step" key={step.label}>
            <span className={`loop-dot ${step.state}`}>{step.state === "failed" ? "✕" : "✓"}</span>
            <span>{step.label}</span>
            {index < testLoop.length - 1 && <i className="loop-arrow">→</i>}
          </div>
        ))}
      </div>
      <div className="results-head">
        <span>Test Result (Latest Run)</span>
        <button type="button" className="mini-btn cyan">View Log</button>
      </div>
      <div className="results">
        {testResults.map((row) => (
          <div className="result-row" key={row.name}>
            <span className={`result-check ${row.pass ? "pass" : "fail"}`}>✓</span>
            <span>{row.name}</span>
            <span className="muted">{row.done} / {row.total}</span>
            <span className={`status-chip ${row.pass ? "done" : "fail"}`}>{row.pass ? "Pass" : "Fail (1)"}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function GitPanel() {
  const [tab, setTab] = useState("Changes (5)");
  return (
    <Panel icon="⑂" title="Git Control & Checkpoint" demo className="feature">
      <Tabs tabs={["Changes (5)", "Checkpoint", "Branches", "History", "Rollback"]} active={tab} onChange={setTab} />
      {tab === "Changes (5)" ? (
        <div className="git-body">
          <ul className="git-files">
            {gitChanges.map((change) => (
              <li key={change.file}>
                <span>{change.file}</span>
                <b className={`flag ${change.flag}`}>{change.flag}</b>
              </li>
            ))}
          </ul>
          <div className="git-diff">
            <div className="muted">{gitDiff.file}</div>
            <div className="diff-line removed">− {gitDiff.removed}</div>
            <div className="diff-line added">+ {gitDiff.added}</div>
          </div>
        </div>
      ) : (
        <div className="plain-note">{tab} — ยังเป็นข้อมูลจำลอง</div>
      )}
      <div className="git-actions">
        <button type="button" className="mini-btn cyan">▣ Create Checkpoint</button>
        <button type="button" className="mini-btn red">✕ Rollback</button>
        <button type="button" className="mini-btn green">⑂ Open Pull Request</button>
      </div>
    </Panel>
  );
}
