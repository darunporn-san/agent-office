"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { TeamRole } from "@/data/projects";
import type { RunState } from "@/data/run";
import { activeOf } from "@/data/run";
import {
  autoLayout, defaultWorkflow, HEIGHT, TASKS, taskById, taskWarnings, WIDTH, WORLD,
  type Point, type WorkflowConfig,
} from "@/data/workflow";
import "./workflow.css";
import { qaById, qaInScope, defaultQaTasks, qaInputNames, type QaMode, type QaSettings } from "@/data/qa";

const stageNames: Record<string, string> = {
  ba: "01-ba", sa: "02-sa", "ux-ui": "01-ux-ui", backend: "03-backend", frontend: "04-frontend",
  review: "05-review", "test-plan": "01-test-plan", "test-cases": "04-test-cases",
  test: "06-test", regression: "07-regression", report: "08-report", devops: "03-devops",
};
const icons: Record<string, string> = {
  ba: "▤", sa: "▦", "ux-ui": "◫", backend: "⌘", frontend: "‹/›", reviewer: "◇", tester: "⚗", devops: "⚙",
};
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
type Drag = { id?: string; origin: Point; start: Point; moved: boolean };

export function WorkflowCanvas({ projectId, team, state, visible, onDirty }: {
  projectId: string;
  team: TeamRole[];
  state?: RunState | null;
  visible: boolean;
  onDirty: (dirty: boolean) => void;
}) {
  const [config, setConfig] = useState<WorkflowConfig | null>(null);
  const [inputs, setInputs] = useState<string[]>([]);
  const [version, setVersion] = useState<number>();
  const [running, setRunning] = useState<string[]>([]);
  const [approvedText, setApprovedText] = useState("");
  const [inputError, setInputError] = useState(false);
  const [selected, select] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const url = "/api/projects/" + encodeURIComponent(projectId) + "/workflow";

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw Error();
      const data = await response.json();
      setConfig(data.config);
      setApprovedText(JSON.stringify(data.config.qa?.approved ?? {}, null, 2));
      setInputs(data.inputs);
      setVersion(data.version);
      setRunning(data.active ?? []);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("โหลด Workflow ไม่สำเร็จ");
    });
    return () => controller.abort();
  }, [url]);

  function fit() {
    const box = viewport.current;
    if (!box) return;
    const scale = Math.min(box.clientWidth / WORLD.width, box.clientHeight / WORLD.height);
    setZoom(scale);
    setOffset({ x: (box.clientWidth - WORLD.width * scale) / 2, y: (box.clientHeight - WORLD.height * scale) / 2 });
  }

  useEffect(() => {
    if (visible && config && viewport.current) {
      const scale = Math.min(0.95, viewport.current.clientHeight / WORLD.height);
      setZoom(scale);
      setOffset({ x: 0, y: 0 });
    }
  }, [visible, !!config]);

  if (!config) return <p className="office-note">{message || "กำลังโหลด Workflow…"}</p>;
  const agents = new Map(team.map((member) => [member.key, member]));
  const enabled = new Set(team.filter((member) => member.enabled).map((member) => member.key));
  const warnings = taskWarnings(config, enabled, inputs);
  const available = team.filter((member) => member.enabled && member.available);
  const development = available.some((member) => ["backend", "frontend"].includes(member.key));
  const inScope = (id: string) => {
    const node = taskById.get(id)!;
    const agent = available.find((member) => member.key === node.agentId);
    return !!agent && (node.agentId !== "tester" || qaInScope(id, !!agent.canExecuteTests, development, config.qa));
  };
  const active = state ? activeOf(state) : [];
  const execution = (id: string) => {
    const node = taskById.get(id)!;
    if (state?.workflow?.disabled.includes(id)) return "skipped";
    const stage = qaById.has(id) ? id : stageNames[node.stage];
    const matches = (name: string) => name === stage || name.startsWith(stage + "-retry-");
    if (active.some((item) => matches(item.name)) || (!state?.finished && running.includes(id))) return "running";
    const record = state?.stages.findLast((item) => matches(item.name));
    if (record?.status === "failed") return record.summary.startsWith("Missing dependencies:") ? "blocked" : "failed";
    if (record?.status === "completed") return "done";
    return "idle";
  };
  const status = (id: string) => {
    const node = taskById.get(id)!;
    if (!enabled.has(node.agentId)) return "locked";
    if (config.disabled.includes(id)) return "off";
    const result = execution(id);
    if (result === "running" || result === "failed" || result === "blocked") return result;
    if (warnings.has(id)) return "blocked";
    if (result === "done") return "done";
    return "ready";
  };
  const count = TASKS.filter((node) => enabled.has(node.agentId) && !config.disabled.includes(node.id)).length;
  const planned = TASKS.filter((node) => inScope(node.id) && !config.disabled.includes(node.id));
  const current = selected && taskById.get(selected);
  const settings: QaSettings = config.qa ?? { mode: "full-stack", projectType: "existing" };
  const change = (patch: Partial<WorkflowConfig>) => {
    setConfig({ ...config, ...patch });
    setDirty(true);
    onDirty(true);
    setMessage("");
  };
  const toggle = (id: string) => {
    if (saving || status(id) === "locked" || execution(id) === "running") return;
    change({ disabled: config.disabled.includes(id) ? config.disabled.filter((item) => item !== id) : [...config.disabled, id] });
  };
  function updateSettings(patch: Partial<QaSettings>) {
    change({ qa: { ...settings, ...patch } });
  }
  function changeMode(mode: QaMode) {
    const defaults = defaultQaTasks(mode);
    const disabled = TASKS.filter(node => {
      if (node.agentId !== "tester" || !enabled.has("tester") || execution(node.id) === "running") {
        return config!.disabled.includes(node.id);
      }
      return !defaults.includes(node.id);
    }).map(task => task.id);
    change({ disabled, qa: { ...settings, mode } });
  }
  async function save() {
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(config),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setConfig(data);
      setDirty(false);
      onDirty(false);
      setMessage("บันทึกแล้ว");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }
  function scaleTo(next: number) {
    const box = viewport.current!;
    const x = box.clientWidth / 2;
    const y = box.clientHeight / 2;
    const scale = Math.min(2, Math.max(0.1, next));
    setOffset({ x: x + (offset.x - x) * scale / zoom, y: y + (offset.y - y) * scale / zoom });
    setZoom(scale);
  }
  function start(event: PointerEvent<HTMLElement>, id?: string) {
    if (event.button !== 0 || saving) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, origin: id ? config!.positions[id] : offset, start: { x: event.clientX, y: event.clientY }, moved: false };
    select(id);
  }
  function move(event: PointerEvent) {
    const item = drag.current;
    if (!item) return;
    const dx = event.clientX - item.start.x;
    const dy = event.clientY - item.start.y;
    if (!item.moved && Math.hypot(dx, dy) < 4) return;
    item.moved = true;
    if (!item.id) {
      setOffset({ x: item.origin.x + dx, y: item.origin.y + dy });
      return;
    }
    const position = {
      x: clamp(item.origin.x + dx / zoom, WORLD.width - WIDTH),
      y: clamp(item.origin.y + dy / zoom, WORLD.height - HEIGHT),
    };
    change({ positions: { ...config!.positions, [item.id]: position } });
  }
  return (
    <div className="workflow-canvas">
      <div className="wf-toolbar">
        <strong>{count}/{TASKS.length} enabled</strong>
        <span>รอบถัดไป {planned.length} งาน</span>
        <button aria-label="Zoom out" onClick={() => scaleTo(zoom / 1.2)}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button aria-label="Zoom in" onClick={() => scaleTo(zoom * 1.2)}>+</button>
        <button onClick={fit}>Fit View</button>
        <button disabled={saving} onClick={() => { change({ positions: autoLayout() }); fit(); }}>Auto Layout</button>
        <button disabled={saving} onClick={() => {
          const locked = config.disabled.filter((id) => !enabled.has(taskById.get(id)!.agentId) || status(id) === "running");
          const defaults = defaultWorkflow(config.qa);
          change({ ...defaults, disabled: defaults.disabled.filter(id => enabled.has(taskById.get(id)!.agentId)).concat(locked), configVersion: config.configVersion });
          fit();
        }}>Restore Default</button>
        <button className="wf-save" disabled={!dirty || saving || inputError} onClick={save}>{saving ? "Saving…" : "Save Workflow"}</button>
      </div>
      <details className="wf-settings">
        <summary>QA · {settings.mode} · {settings.projectType}</summary>
        <div>
          <label>Project Mode<select value={settings.mode} disabled={saving} onChange={e => changeMode(e.target.value as QaMode)}>
            <option value="full-stack">Full Stack</option><option value="frontend-only">Frontend Only</option>
            <option value="api-only">API Only</option><option value="qa-only">QA Only</option>
          </select></label>
          <label>Project Type<select value={settings.projectType} onChange={e => updateSettings({ projectType: e.target.value as QaSettings["projectType"] })}>
            <option value="greenfield">Greenfield</option><option value="existing">Existing Project</option>
          </select></label>
          <label>Target Build<input value={settings.targetBuild ?? ""} onChange={e => updateSettings({ targetBuild: e.target.value })} /></label>
          <label>Environment<input value={settings.environment ?? ""} onChange={e => updateSettings({ environment: e.target.value })} /></label>
          <label>Target URL<input type="url" value={settings.targetUrl ?? ""} onChange={e => updateSettings({ targetUrl: e.target.value })} /></label>
          <label className="wf-approved">Approved inputs · Requirement v{version ?? "—"}
            <textarea rows={4} value={approvedText} onChange={event => {
              const text = event.target.value;
              setApprovedText(text);
              try {
                const approved = JSON.parse(text || "{}");
                if (!approved || Array.isArray(approved) || typeof approved !== "object" ||
                    Object.values(approved).some(value => typeof value !== "string")) throw Error();
                setInputError(false);
                updateSettings({ approved: Object.keys(approved).length ? approved : undefined, requirementVersion: version });
              } catch {
                setInputError(true);
                setDirty(true);
                onDirty(true);
              }
            }} />
          </label>
          <small>ใช้ JSON ที่มีชื่อ Input เป็น key และเนื้อหาเป็นข้อความ · {qaInputNames.join(", ")}</small>
          {inputError && <span role="alert">ตรวจรูปแบบ JSON ก่อนบันทึก</span>}
        </div>
      </details>
      <div className="wf-agents">{team.map((member) =>
        <span key={member.key} className={member.enabled ? "" : "muted"}>
          <i style={{ background: member.enabled ? member.color : "#637185" }} />{member.role}
        </span>)}
      </div>
      <div className="wf-viewport" ref={viewport} onPointerDown={(event) => start(event)} onPointerMove={move}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <div className="wf-world" style={{ ...WORLD, transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom})` }}>
          <svg width={WORLD.width} height={WORLD.height} aria-hidden="true">
            <defs><marker id="wf-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
              <path d="M0 0 L6 3 L0 6Z" fill="context-stroke" />
            </marker></defs>
            {TASKS.flatMap(({ id }) => config.dependencies[id].map((source) => {
              const from = config.positions[source], to = config.positions[id];
              const x = from.x + WIDTH, y = from.y + HEIGHT / 2, end = to.y + HEIGHT / 2;
              const curve = Math.max(28, Math.abs(to.x - x) / 2);
              const states = [status(source), status(id)];
              const edge = ["locked", "off", "failed", "blocked", "running"].find((value) => states.includes(value))
                ?? (states[0] === "done" ? "done" : "ready");
              return <path key={source + "-" + id} className={edge} markerEnd="url(#wf-arrow)"
                d={`M${x} ${y} C${x + curve} ${y} ${to.x - curve} ${end} ${to.x} ${end}`} />;
            }))}
          </svg>
          {TASKS.map((node) => {
            const agent = agents.get(node.agentId);
            const mode = status(node.id);
            const deps = node.dependencies.map((id) => taskById.get(id)!.taskName).join(", ");
            return <button key={node.id} className={`wf-node ${mode}`} aria-pressed={selected === node.id}
              disabled={mode === "locked"} data-task={node.id}
              title={`${agent?.role} · ${node.taskName}\nDependencies: ${deps || "—"}\nInputs: ${node.requiredArtifacts?.join(", ") || "—"}\nOutput: ${node.outputArtifacts.join(", ") || "—"}\n${state?.stages.findLast(item => item.name === node.id)?.summary ?? warnings.get(node.id) ?? ""}`}
              style={{ left: config.positions[node.id].x, top: config.positions[node.id].y, width: WIDTH, height: HEIGHT,
                color: agent?.color }}
              onPointerDown={(event) => start(event, node.id)} onClick={() => select(node.id)}
              onDoubleClick={() => toggle(node.id)}>
              <b>{icons[node.agentId]}</b><strong>{node.taskName}</strong>
              <small>{agent?.role}{agent?.enabled && !inScope(node.id) ? " · รอเปิดขั้นนี้" : ""}</small>
              <span className="wf-status">{({ locked: "🔒", off: "○", running: "●", done: "✓", failed: "×", blocked: "!", ready: "●" })[mode]}</span>
            </button>;
          })}
        </div>
        <svg className="wf-map" viewBox={`0 0 ${WORLD.width} ${WORLD.height}`} aria-label="Minimap"
          onPointerDown={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setOffset({ x: viewport.current!.clientWidth / 2 - (event.clientX - rect.left) / rect.width * WORLD.width * zoom,
              y: viewport.current!.clientHeight / 2 - (event.clientY - rect.top) / rect.height * WORLD.height * zoom });
          }}>
          {TASKS.map((node) => <rect key={node.id} {...config.positions[node.id]} width={WIDTH} height={HEIGHT}
            fill={enabled.has(node.agentId) && !config.disabled.includes(node.id) ? agents.get(node.agentId)?.color : "#475363"} />)}
          <rect x={-offset.x / zoom} y={-offset.y / zoom} width={(viewport.current?.clientWidth ?? 0) / zoom}
            height={(viewport.current?.clientHeight ?? 0) / zoom} fill="none" stroke="white" strokeWidth="12" />
        </svg>
      </div>
      <div className="wf-footer">
        <span>● Enabled · ○ Off · 🔒 Locked · ◉ Running · ✓ Done · ! Blocked · × Failed</span>
        <span>ดับเบิลคลิกเพื่อเปิด/ปิด · ลากพื้นหลังเพื่อเลื่อน · ลากงานเพื่อจัดตำแหน่ง</span>
        {current && <strong>{current.taskName} · {config.disabled.includes(current.id) ? "Off" : "Enabled"} · รอบที่เลือก {execution(current.id)}
          <button disabled={saving || execution(current.id) === "running" || status(current.id) === "locked"} onClick={() => toggle(current.id)}>
            {config.disabled.includes(current.id) ? "เปิด Task" : "ปิด Task"}
          </button></strong>}
        {warnings.size > 0 && <span className="wf-warning">{warnings.size} งานรอ Dependency · {Array.from(warnings).map(([id, reason]) => taskById.get(id)?.taskName + " " + reason).join(" · ")}</span>}
        {message && <span role="status">{message}</span>}
      </div>
    </div>
  );
}
