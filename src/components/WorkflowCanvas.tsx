"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { TeamRole } from "@/data/projects";
import type { RunState } from "@/data/run";
import { activeOf } from "@/data/run";
import { taskDetails, type ReadinessResponse } from "@/data/readiness-response";
import {
  autoLayout, defaultWorkflow, HEIGHT, TASKS, taskById, WIDTH, WORLD,
  type Point, type Task, type WorkflowConfig,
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

// Lay out the visible graph independently of saved positions in the full canvas.
function filteredLayout(nodes: Task[]): Record<string, Point> {
  const columns: Task[][] = [];
  const depth = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    const parents = node.dependencies.filter(id => depth.has(id));
    const column = Math.max(0, ...parents.map(id => depth.get(id)! + 1));
    depth.set(node.id, column);
    (columns[column] ??= []).push(node);
    for (const parent of parents) {
      const list = children.get(parent) ?? [];
      list.push(node.id);
      children.set(parent, list);
    }
  }

  const positions: Record<string, Point> = {};
  const rowGap = HEIGHT + 48;
  for (let index = columns.length - 1; index >= 0; index--) {
    const column = columns[index].sort((a, b) => a.lane - b.lane);
    const targets = column.map((node, row) => {
      const next = children.get(node.id) ?? [];
      if (!next.length) return (row - (column.length - 1) / 2) * rowGap;
      const ys = next.map(id => positions[id].y);
      return (Math.min(...ys) + Math.max(...ys)) / 2;
    });
    // Keep each branch centered while leaving room between adjacent cards.
    const rows = targets.map((target, row) => target - row * rowGap);
    for (let row = 1; row < rows.length; row++) rows[row] = Math.max(rows[row], rows[row - 1]);
    const shift = (targets.reduce((sum, y) => sum + y, 0) -
      rows.reduce((sum, y, row) => sum + y + row * rowGap, 0)) / column.length;
    column.forEach((node, row) => {
      positions[node.id] = { x: index * (WIDTH + 64), y: rows[row] + row * rowGap + shift };
    });
  }
  return positions;
}
const panAxis = (value: number, viewportSize: number, contentSize: number) => {
  const space = viewportSize - contentSize;
  return space >= 0 ? space / 2 : Math.max(space, Math.min(0, value));
};

function visibleBounds(ids: string[], positions: Record<string, Point>) {
  if (!ids.length) return { width: 1, height: 1, x: 0, y: 0 };
  const points = ids.map(id => positions[id]);
  const x = Math.min(...points.map(point => point.x)) - 24;
  const y = Math.min(...points.map(point => point.y)) - 24;
  return {
    x, y,
    width: Math.max(...points.map(point => point.x)) + WIDTH + 24 - x,
    height: Math.max(...points.map(point => point.y)) + HEIGHT + 24 - y,
  };
}
type Drag = { id?: string; origin: Point; start: Point; moved: boolean };

export function WorkflowCanvas({ projectId, team, state, visible, onDirty, readiness }: {
  readiness: ReadinessResponse | null;
  projectId: string;
  team: TeamRole[];
  state?: RunState | null;
  visible: boolean;
  onDirty: (dirty: boolean) => void;
}) {
  const [config, setConfig] = useState<WorkflowConfig | null>(null);
  const [version, setVersion] = useState<number>();
  const [approvedText, setApprovedText] = useState("");
  const [inputError, setInputError] = useState(false);
  const [selected, select] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const url = "/api/projects/" + encodeURIComponent(projectId) + "/workflow";
  const savedVersion = readiness?.configVersion;

  useEffect(() => {
    if (dirty || (config && (savedVersion === undefined || config.configVersion >= savedVersion))) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw Error();
      const data = await response.json();
      if (controller.signal.aborted) return;
      setConfig(data.config);
      setApprovedText(JSON.stringify(data.config.qa?.approved ?? {}, null, 2));
      setVersion(data.version);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("โหลด Workflow ไม่สำเร็จ");
    });
    return () => controller.abort();
  }, [url, savedVersion, dirty, config?.configVersion]);

  useEffect(() => {
    const box = viewport.current;
    if (!visible || !config || !box) return;
    const observer = new ResizeObserver(() => setSize({ width: box.clientWidth, height: box.clientHeight }));
    observer.observe(box);
    return () => observer.disconnect();
  }, [visible, !!config]);

  const [fitMode, setFitMode] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setFitMode(onlyEnabled);
    setOffset({ x: 0, y: 0 });
    setZoom(Math.min(0.95, size.height / WORLD.height) || 1);
  }, [visible, onlyEnabled, size.height]);

  if (!config) return <p className="office-note">{message || "กำลังโหลด Workflow…"}</p>;
  const agents = new Map(team.map((member) => [member.key, member]));
  const enabled = new Set(team.filter((member) => member.enabled).map((member) => member.key));
  const available = team.filter((member) => member.enabled);
  const tasks = !dirty && readiness?.configVersion === config.configVersion ? readiness.taskReadiness : undefined;
  const details = (id: string) => {
    const task = tasks?.[id];
    if (!task) return "Readiness unavailable";
    const unit = readiness?.executionUnits.find(item => item.taskIds.includes(id));
    return [taskDetails(task), ...(unit?.dispatchReasons ?? []).map(reason => reason.message)].join("\n");
  };
  const warnings = new Map<string, string>();
  for (const task of Object.values(tasks ?? {})) {
    if (task.readinessStatus === "BLOCKED") warnings.set(task.taskId, task.blockingReasons[0]?.message ?? "Blocked");
  }
  const development = available.some((member) => ["backend", "frontend"].includes(member.key));
  const inScope = (id: string) => {
    const node = taskById.get(id)!;
    const agent = available.find((member) => member.key === node.agentId);
    return !!agent && (node.agentId !== "tester" || qaInScope(id, true, development, config.qa));
  };
  const active = state ? activeOf(state) : [];
  const execution = (id: string) => {
    const node = taskById.get(id)!;
    if (state?.workflow?.disabled.includes(id)) return "skipped";
    const stage = qaById.has(id) ? id : stageNames[node.stage];
    const matches = (name: string) => name === stage || name.startsWith(stage + "-retry-");
    if (active.some((item) => matches(item.name)) || tasks?.[id]?.executionStatus === "RUNNING") return "running";
    const record = state?.stages.findLast((item) => matches(item.name));
    if (record?.status === "failed") return record.summary.startsWith("Missing dependencies:") ? "blocked" : "failed";
    if (record?.status === "completed") return tasks?.[id]?.completionEvidence === "VERIFIED" ? "done" : "unverified";
    return "idle";
  };
  const status = (id: string) => {
    const node = taskById.get(id)!;
    if (!enabled.has(node.agentId)) return "locked";
    const result = execution(id);
    if (result === "running" || result === "failed" || result === "blocked") return result;
    if (config.disabled.includes(id)) return "off";
    if (!inScope(id)) return "off";
    if (result === "done") return "done";
    if (tasks?.[id]?.readinessStatus !== "READY") return "blocked";
    return "ready";
  };
  const count = TASKS.filter((node) => enabled.has(node.agentId) && !config.disabled.includes(node.id)).length;
  const planned = TASKS.filter((node) => inScope(node.id) && !config.disabled.includes(node.id));
  const visibleTasks = onlyEnabled
    ? TASKS.filter((node) => {
      return inScope(node.id);
    })
    : TASKS;
  const visibleIds = new Set(visibleTasks.map((node) => node.id));
  const layout = onlyEnabled ? filteredLayout(visibleTasks) : config.positions;
  const bounds = visibleBounds([...visibleIds], layout);
  const viewWorld = { width: bounds.width, height: bounds.height };
  const viewPositions = Object.fromEntries(visibleTasks.map(({ id }) => [id, {
    x: layout[id].x - bounds.x, y: layout[id].y - bounds.y,
  }]));
  const fitScale = Math.min(1, size.width / bounds.width, size.height / bounds.height) || 1;
  const scale = fitMode ? fitScale : zoom;
  const constrain = (point: Point, factor = scale) => ({
    x: panAxis(point.x, size.width, bounds.width * factor),
    y: panAxis(point.y, size.height, bounds.height * factor),
  });
  const pan = constrain(offset);
  const canPan = bounds.width * scale > size.width + 1 || bounds.height * scale > size.height + 1;
  function fit() {
    setFitMode(true);
    setOffset({ x: 0, y: 0 });
  }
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
    const x = size.width / 2;
    const y = size.height / 2;
    const factor = Math.min(2, Math.max(0.1, next));
    setOffset(constrain({ x: x + (pan.x - x) * factor / scale, y: y + (pan.y - y) * factor / scale }, factor));
    setFitMode(false);
    setZoom(factor);
  }
  function start(event: PointerEvent<HTMLElement>, id?: string) {
    if (event.button !== 0 || saving) return;
    event.stopPropagation();
    select(id);
    if (id && onlyEnabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, origin: id ? config!.positions[id] : pan, start: { x: event.clientX, y: event.clientY }, moved: false };
  }
  function move(event: PointerEvent) {
    const item = drag.current;
    if (!item) return;
    const dx = event.clientX - item.start.x;
    const dy = event.clientY - item.start.y;
    if (!item.moved && Math.hypot(dx, dy) < 4) return;
    item.moved = true;
    if (!item.id) {
      setOffset(constrain({ x: item.origin.x + dx, y: item.origin.y + dy }));
      return;
    }
    const position = {
      x: clamp(item.origin.x + dx / scale, WORLD.width - WIDTH),
      y: clamp(item.origin.y + dy / scale, WORLD.height - HEIGHT),
    };
    change({ positions: { ...config!.positions, [item.id]: position } });
  }
  return (
    <div className="workflow-canvas">
      <div className="wf-toolbar">
        <strong>{count}/{TASKS.length} enabled</strong>
        <span>รอบถัดไป {planned.length} งาน</span>
        <div className="wf-filter" role="group" aria-label="แสดงงานใน Workflow">
          <button aria-pressed={!onlyEnabled} onClick={() => setOnlyEnabled(false)}>ดูทั้งหมด</button>
          <button aria-pressed={onlyEnabled} onClick={() => setOnlyEnabled(true)}>เฉพาะ Agent ที่เปิด</button>
        </div>
        <button aria-label="Zoom out" onClick={() => scaleTo(scale / 1.2)}>−</button>
        <span>{Math.round(scale * 100)}%</span>
        <button aria-label="Zoom in" onClick={() => scaleTo(scale * 1.2)}>+</button>
        <button onClick={() => fit()}>Fit View</button>
        <button disabled={saving || onlyEnabled} onClick={() => { change({ positions: autoLayout() }); fit(); }}>Auto Layout</button>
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
          <label className="wf-approved">Approved inputs · Requirement v{readiness ? readiness.requirementVersion ?? "—" : version ?? "—"}
            <textarea rows={4} value={approvedText} onChange={event => {
              const text = event.target.value;
              setApprovedText(text);
              try {
                const approved = JSON.parse(text || "{}");
                if (!approved || Array.isArray(approved) || typeof approved !== "object" ||
                    Object.values(approved).some(value => typeof value !== "string")) throw Error();
                setInputError(false);
                updateSettings({ approved: Object.keys(approved).length ? approved : undefined,
                  requirementVersion: readiness ? readiness.requirementVersion ?? undefined : version });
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
        <div className="wf-world" style={{ ...viewWorld, transform: `translate(${pan.x}px,${pan.y}px) scale(${scale})` }}>
          <svg width={viewWorld.width} height={viewWorld.height} aria-hidden="true">
            <defs><marker id="wf-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
              <path d="M0 0 L6 3 L0 6Z" fill="context-stroke" />
            </marker></defs>
            {visibleTasks.flatMap(({ id }) => config.dependencies[id].filter((source) => visibleIds.has(source)).map((source) => {
              const from = viewPositions[source], to = viewPositions[id];
              const x = from.x + WIDTH, y = from.y + HEIGHT / 2, end = to.y + HEIGHT / 2;
              const curve = Math.max(28, Math.abs(to.x - x) / 2);
              const states = [status(source), status(id)];
              const edge = ["locked", "off", "failed", "blocked", "running"].find((value) => states.includes(value))
                ?? (states[0] === "done" ? "done" : "ready");
              return <path key={source + "-" + id} className={edge} markerEnd="url(#wf-arrow)"
                d={`M${x} ${y} C${x + curve} ${y} ${to.x - curve} ${end} ${to.x} ${end}`} />;
            }))}
          </svg>
          {visibleTasks.map((node) => {
            const agent = agents.get(node.agentId);
            const mode = status(node.id);
            const deps = node.dependencies.map((id) => taskById.get(id)!.taskName).join(", ");
            return <button key={node.id} className={`wf-node ${mode}`} aria-pressed={selected === node.id}
              disabled={mode === "locked"} data-task={node.id}
              title={`${agent?.role} · ${node.taskName}\nDependencies: ${deps || "—"}\nInputs: ${node.requiredArtifacts?.join(", ") || "—"}\nOutput: ${node.outputArtifacts.join(", ") || "—"}\n${details(node.id)}`}
              style={{ left: viewPositions[node.id].x, top: viewPositions[node.id].y, width: WIDTH, height: HEIGHT,
                color: agent?.color }}
              onPointerDown={(event) => start(event, node.id)} onClick={() => select(node.id)}
              onDoubleClick={() => toggle(node.id)}>
              <b>{icons[node.agentId]}</b><strong>{node.taskName}</strong>
              <small>{agent?.role}{agent?.enabled && !inScope(node.id) ? " · รอเปิดขั้นนี้" : ""}</small>
              <span className="wf-status">{({ locked: "🔒", off: "○", running: "●", done: "✓", failed: "×", blocked: "!", ready: "●" })[mode]}</span>
            </button>;
          })}
        </div>
        {canPan && <svg className="wf-map" viewBox={`0 0 ${viewWorld.width} ${viewWorld.height}`} aria-label="Minimap"
          onPointerDown={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setOffset(constrain({ x: size.width / 2 - (event.clientX - rect.left) / rect.width * viewWorld.width * scale,
              y: size.height / 2 - (event.clientY - rect.top) / rect.height * viewWorld.height * scale }));
          }}>
          {visibleTasks.map((node) => <rect key={node.id} {...viewPositions[node.id]} width={WIDTH} height={HEIGHT}
            fill={["locked", "off", "blocked"].includes(status(node.id)) ? "#475363" : agents.get(node.agentId)?.color} />)}
          <rect x={Math.max(0, -pan.x / scale)} y={Math.max(0, -pan.y / scale)} width={Math.min(bounds.width, size.width / scale)}
            height={Math.min(bounds.height, size.height / scale)} fill="none" stroke="white" strokeWidth="12" />
        </svg>}
      </div>
      <div className="wf-footer">
        <span>● Enabled · ○ Off · 🔒 Locked · ◉ Running · ✓ Done · ! Blocked · × Failed</span>
        <span>ดับเบิลคลิกเพื่อเปิด/ปิด · ลากพื้นหลังเพื่อเลื่อน · ลากงานเพื่อจัดตำแหน่ง</span>
        {current && <strong title={details(current.id)}>
          {current.taskName} · {config.disabled.includes(current.id) ? "Off" : tasks?.[current.id]?.readinessStatus ?? "—"} · รอบที่เลือก {execution(current.id)}
          <button disabled={saving || execution(current.id) === "running" || status(current.id) === "locked"} onClick={() => toggle(current.id)}>
            {config.disabled.includes(current.id) ? "เปิด Task" : "ปิด Task"}
          </button></strong>}
        {warnings.size > 0 && <span className="wf-warning" title={Array.from(warnings).map(([id, reason]) =>
          taskById.get(id)?.taskName + " " + reason).join("\n")}>{warnings.size} งานรอ Dependency</span>}
        {message && <span role="status">{message}</span>}
      </div>
    </div>
  );
}
