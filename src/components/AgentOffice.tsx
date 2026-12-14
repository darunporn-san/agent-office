"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  activities as initialActivities,
  agents as mockAgents,
  workflow as mockWorkflow,
} from "@/data/mock";
import { modelForRole } from "@/config/agents";
import { applyRun, liveWorkflow, runActivities, type RunSnapshot } from "@/data/run";
import Link from "next/link";
import { requirements, tasks } from "@/data/dashboard-mock";
import type { ProjectInfo, RequirementInfo } from "@/data/projects";
import type { Activity, Agent, TeamMember } from "@/data/types";
import { PixelCorner, PixelDesk, PixelFace } from "./PixelScene";
import { TeamConfigModal } from "./TeamConfigModal";
import { TopBar } from "./TopBar";
import {
  AgentChatPanel,
  ArtifactsPanel,
  GitPanel,
  KnowledgePanel,
  Panel,
  ProjectOverviewPanel,
  RequirementIntakePanel,
  RequirementsPanel,
  TaskBoardPanel,
  TestLoopPanel,
  VersionControlPanel,
} from "./Panels";

const ROLES = ["BA", "SA", "UX/UI", "Backend", "Frontend", "DevOps", "Reviewer", "Tester"];

const PRESETS = ["Frontend Only – Existing API", "Full Stack", "Backend Only", "Review & Test Only"];

const isSkipped = (agent?: Agent) => !agent || agent.task.startsWith("ไม่ได้");

const statusLabel = {
  working: "Working",
  idle: "Idle",
  completed: "Done",
  error: "Failed",
};

const spareAgents: Array<Pick<Agent, "name" | "role" | "color">> = [
  { name: "Echo", role: "วิจัย", color: "#f87171" },
  { name: "Orbit", role: "วิเคราะห์", color: "#38bdf8" },
  { name: "Mochi", role: "ผู้ช่วย", color: "#f9a8d4" },
  { name: "Volt", role: "อัตโนมัติ", color: "#fde047" },
];

const STALL_MS = 30 * 60_000;
const HEARTBEAT_STALL_MS = 20_000;
const RUN_POLL_MS = 700;
const LIST_POLL_MS = 2000;

const nowClock = () => new Date().toLocaleTimeString("th-TH", { hour12: false });

function toAgent(member: TeamMember): Agent {
  return {
    id: member.role.toLowerCase(),
    name: member.name,
    role: member.role,
    status: "idle",
    task: "รอเริ่มรอบงานจริง",
    color: member.color,
  };
}

export function AgentOffice({ project, openTeamConfig = false }: { project: ProjectInfo; openTeamConfig?: boolean }) {
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agent[]>(mockAgents);
  const [activities, setActivities] = useState<Activity[]>(initialActivities);
  const [running, setRunning] = useState(false);
  const [armed, setArmed] = useState(false);
  const [approved, setApproved] = useState(false);
  const [run, setRun] = useState<RunSnapshot | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [preset, setPreset] = useState(PRESETS[0] ?? "");
  const [teamModal, setTeamModal] = useState(openTeamConfig);
  const [requirement, setRequirement] = useState<RequirementInfo | null>(null);
  const nextActivityId = useRef(initialActivities.length + 1);
  const tick = useRef(0);
  const spareIndex = useRef(0);
  const progress = useRef({ signature: "", at: 0 });
  const followedId = useRef<string | undefined>(undefined);
  const dismissedId = useRef<string | undefined>(undefined);
  const followLatest = useRef(false);

  const runState = run?.state ?? null;
  const runId = run?.runId;
  const runFinished = runState?.finished ?? false;
  const runActive = !!run && !runFinished && !runError;
  const awaiting = runActive && !!runState?.awaitingApproval;

  // โหลด team config จาก server (เฉพาะ enabled agents) — ใช้เป็น basis ของ Team Status
  const applyTeam = useCallback((members: TeamMember[]) => {
    setTeam(members);
    setAgents((current) => [
      ...members.map(toAgent),
      ...current.filter((agent) => !ROLES.includes(agent.role)),
    ]);
    setTeamError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadTeam = async () => {
      try {
        const response = await fetch(`/api/projects/${project.id}/team`, { cache: "no-store" });
        if (!response.ok) throw new Error(`Could not load team (HTTP ${response.status})`);
        const data = (await response.json()) as { members: TeamMember[] };
        if (!cancelled) applyTeam(data.members);
      } catch (error) {
        if (!cancelled) setTeamError(error instanceof Error ? error.message : String(error));
      }
    };
    void loadTeam();
    return () => {
      cancelled = true;
    };
  }, [project.id, applyTeam]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/${project.id}/requirement`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { requirement?: RequirementInfo } | null) => {
        if (!cancelled && data?.requirement) setRequirement(data.requirement);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  const liveAgents = useMemo(
    () => (runState ? agents.map((agent) => applyRun(agent, runState)) : agents),
    [agents, runState],
  );

  const stats = useMemo(
    () => ({
      total: liveAgents.length,
      working: liveAgents.filter((agent) => agent.status === "working").length,
      completed: liveAgents.filter((agent) => agent.status === "completed").length,
      idle: liveAgents.filter((agent) => agent.status === "idle").length,
      tokens: run?.usage
        ? run.usage.totalInputTokens +
          run.usage.totalOutputTokens +
          run.usage.totalCacheReadInputTokens +
          run.usage.totalCacheCreationInputTokens
        : null,
      cost: run?.usage?.totalCostUsd ?? null,
    }),
    [liveAgents, run],
  );

  const steps = runState ? liveWorkflow(runState) : mockWorkflow;
  const feed = runState ? runActivities(runState) : activities;

  useEffect(() => {
    followedId.current = runId;
  }, [runId]);

  // mock feed: เริ่มเมื่อกด Resume All เท่านั้น และไม่ทำงานขณะตามรอบจริง
  useEffect(() => {
    if (!running || run) return;

    const timer = window.setInterval(() => {
      const agent = agents[tick.current % agents.length];
      tick.current += 1;
      if (!agent || agent.status === "idle") return;

      setActivities((current) => [
        {
          id: nextActivityId.current++,
          agent: agent.name,
          message: `${agent.name}: ${agent.task}`,
          time: nowClock(),
          tone: "info" as Activity["tone"],
        },
        ...current,
      ].slice(0, 12));
    }, 3500);

    return () => window.clearInterval(timer);
  }, [agents, running, run]);

  useEffect(() => {
    if (!armed) return;
    let cancelled = false;

    const checkRuns = async () => {
      try {
        const response = await fetch("/api/run", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { runs: Array<{ runId: string }> };
        if (cancelled) return;

        const latest = data.runs[0]?.runId;
        const followed = followedId.current;

        if (followLatest.current) {
          followLatest.current = false;
          if (!latest) {
            setArmed(false);
            setActivities((current) => [
              {
                id: nextActivityId.current++,
                agent: "System",
                message: "ยังไม่พบรอบที่รัน — เริ่มรัน Claude Code ก่อน แล้วกด Follow Run อีกครั้ง",
                time: nowClock(),
                tone: "info" as Activity["tone"],
              },
              ...current,
            ].slice(0, 12));
            return;
          }
          progress.current = { signature: "", at: Date.now() };
          setRunError(null);
          setRun({ runId: latest, state: null });
          return;
        }

        if (followed && !data.runs.some((item) => item.runId === followed)) {
          setRun(null);
          setRunError(null);
        } else if (latest && latest !== followed && latest !== dismissedId.current) {
          progress.current = { signature: "", at: Date.now() };
          setRunError(null);
          setRun({ runId: latest, state: null });
        }
      } catch {
        // เซิร์ฟเวอร์ยังไม่พร้อม ลองใหม่รอบถัดไป
      }
    };

    void checkRuns();
    const timer = window.setInterval(checkRuns, LIST_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [armed]);

  useEffect(() => {
    if (!runId || runFinished || runError) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const response = await fetch(`/api/run/${runId}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`อ่านสถานะไม่ได้ (HTTP ${response.status})`);
        const data: RunSnapshot = await response.json();
        if (cancelled) return;

        const signature = `${data.state?.stages.length ?? -1}:${data.state?.active?.map((item) => item.name).join(",") ?? ""}`;
        if (signature !== progress.current.signature) {
          progress.current = { signature, at: Date.now() };
        }
        setRun(data);

        if (data.state?.error) {
          setRunError(data.state.error);
        } else if (data.state?.awaitingApproval) {
          if (Date.now() - (data.updatedAt ?? 0) > HEARTBEAT_STALL_MS) {
            setRunError(`ไม่มี heartbeat จากตัวรออนุมัติเกิน ${HEARTBEAT_STALL_MS / 1000} วินาที เซสชัน Claude Code ที่รออยู่อาจหยุดไปแล้ว การกดอนุมัติจะไม่มีผล`);
          }
        } else if (!data.state?.finished && Date.now() - progress.current.at > STALL_MS) {
          setRunError(`ไม่มีการอัปเดตสถานะนานเกิน ${STALL_MS / 60_000} นาที เซสชัน Claude Code อาจหยุดไปแล้ว`);
        }
      } catch (error) {
        if (!cancelled) setRunError(error instanceof Error ? error.message : String(error));
      }
    };

    void poll();
    const timer = window.setInterval(poll, RUN_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [runId, runFinished, runError]);

  async function decide(decision: "approve" | "reject") {
    if (!runId) return;
    setDeciding(true);
    try {
      const response = await fetch(`/api/run/${runId}/approval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok && response.status !== 409) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `ส่งการตัดสินใจไม่สำเร็จ (HTTP ${response.status})`);
      }
      progress.current = { signature: "", at: Date.now() };
    } catch (error) {
      setRunError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeciding(false);
    }
  }

  function addAgent() {
    const template = spareAgents[spareIndex.current % spareAgents.length];
    spareIndex.current += 1;
    if (!template) return;

    const agent: Agent = {
      id: `${template.name.toLowerCase()}-${spareIndex.current}`,
      name: spareIndex.current > spareAgents.length ? `${template.name} ${spareIndex.current}` : template.name,
      role: template.role,
      status: "idle",
      task: "พร้อมรับงาน",
      color: template.color,
    };
    setAgents((current) => [...current, agent]);
    setActivities((current) => [
      {
        id: nextActivityId.current++,
        agent: "System",
        message: `เพิ่ม ${agent.name} เข้าสู่ทีมแล้ว`,
        time: nowClock(),
        tone: "success" as Activity["tone"],
      },
      ...current,
    ].slice(0, 12));
  }

  function removeAgent(id: string) {
    const agent = agents.find((item) => item.id === id);
    if (!agent || ROLES.includes(agent.role)) return;
    setAgents((current) => current.filter((item) => item.id !== id));
    setActivities((current) => [
      {
        id: nextActivityId.current++,
        agent: "System",
        message: `นำ ${agent.name} ออกจากทีมแล้ว`,
        time: nowClock(),
        tone: "info" as Activity["tone"],
      },
      ...current,
    ].slice(0, 12));
  }

  function startFollowing() {
    followLatest.current = true;
    dismissedId.current = undefined;
    setArmed(true);
  }

  function stopFollowing() {
    dismissedId.current = runId;
    setArmed(false);
    setRun(null);
    setRunError(null);
  }

  function approveWorkflow() {
    setApproved(true);
    setAgents((current) =>
      current.map((agent) =>
        agent.id === "relay"
          ? { ...agent, status: "working", task: "กำลังส่งต่องาน" }
          : agent,
      ),
    );
    setActivities((current) => [
      {
        id: nextActivityId.current++,
        agent: "Human",
        message: "อนุมัติ workflow แล้ว — ยังเป็นการจำลอง ไม่ได้ส่งงานจริง",
        time: nowClock(),
        tone: "success" as Activity["tone"],
      },
      ...current,
    ].slice(0, 12));
  }

  function resetDemo() {
    dismissedId.current = runId;
    followLatest.current = false;
    setArmed(false);
    setAgents(team.length > 0 ? team.map(toAgent) : mockAgents);
    setActivities(initialActivities);
    setRunning(false);
    setApproved(false);
    setRun(null);
    setRunError(null);
    tick.current = 0;
    spareIndex.current = 0;
  }

  const officeLabel = run
    ? runError
      ? "● Stopped"
      : runFinished
        ? "● Finished"
        : awaiting
          ? "● Waiting for approval"
          : "● Running"
    : running
      ? "● Mock Live"
      : "● Paused";


  const officeTone = run ? (runError ? "stopped" : runFinished ? "finished" : awaiting ? "waiting" : "running") : running ? "running" : "paused";
  const taskTotal = tasks.todo.length + tasks.inProgress.length + tasks.done.length + tasks.doneMore;
  const roster = ROLES.map((role) => ({ role, agent: liveAgents.find((item) => item.role === role) }));
  const extras = liveAgents.filter((item) => !ROLES.includes(item.role));
  const enabledCount = liveAgents.filter((item) => ROLES.includes(item.role)).length;

  return (
    <div className="desktop">
      <TopBar active="dashboard" showDashboard>
        <Link href="/" className="project-select" title="กลับไปหน้ารวมโปรเจกต์">▣ Project: {project.name} ⌄</Link>
        <button type="button" className="new-agent" onClick={addAgent}>+ New Agent</button>
      </TopBar>

      <div className="dashboard">
        <aside className="col-left">
          <Panel icon="♙" title={`TEAM STATUS (${liveAgents.length})`}>
            {teamError && <div className="run-error">{teamError}</div>}
            <div className="team-list">
              {liveAgents.map((agent) => {
                const model = modelForRole(agent.role);
                return (
                  <div className="agent-row" key={agent.id}>
                    <PixelFace role={agent.role} color={agent.color} />
                    <div className="agent-copy">
                      <div className="agent-name">
                        <span className="dot" style={{ background: agent.status === "working" ? "#4ade80" : agent.status === "error" ? "#fb7185" : "#fbbf24" }} />
                        {agent.role}
                      </div>
                      <div className="agent-role">
                        {agent.name}
                        {model && <span className="agent-model"> · {model}</span>}
                      </div>
                    </div>
                    <span className={`status ${agent.status}`}>{statusLabel[agent.status]}</span>
                    {!ROLES.includes(agent.role) && (
                      <button
                        type="button"
                        className="remove-agent"
                        onClick={() => removeAgent(agent.id)}
                        aria-label={`ลบ ${agent.name}`}
                        title={`ลบ ${agent.name} ออกจากทีม`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel icon="⑂" title="WORKFLOW">
            <div className="mini-workflow">
              {steps.map((step) => (
                <div className="mini-step" key={step.name}>
                  <span
                    className={`check ${
                      "failed" in step && step.failed ? "failed" : step.done ? "done" : step.active ? "active" : ""
                    }`}
                  >
                    {"failed" in step && step.failed ? "✕" : step.done ? "✓" : step.active ? "●" : ""}
                  </span>
                  <span>{step.name}</span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel icon="◉" title="LIVE RUN">
            <div className="live-run">
              <span className="dot" style={{ background: run ? "#4ade80" : "#fbbf24" }} />
              <div>
                <div>Project: {project.name}</div>
                <div className="muted">{run ? `Run ID: ${run.runId}` : "ยังไม่มีรอบที่กำลังรัน (mock)"}</div>
              </div>
            </div>
          </Panel>

          <PixelCorner />
        </aside>

        <main className="col-main">
          <section className="project-card">
            <span className="project-icon" aria-hidden="true">▣</span>
            <div className="project-title">
              <h1>Project: {project.name}</h1>
              <p>{project.description}</p>
            </div>
            <div className="project-chips">
              <div className="info-chip"><i>▤</i><span>REQUIREMENT<b>{requirements.length} items</b></span></div>
              <div className="info-chip"><i>▦</i><span>TASKS<b>{taskTotal}</b></span></div>
              <div className="info-chip"><i>▷</i><span>RUN ID<b>{run?.runId ?? "—"}</b></span></div>
              <span className="demo-tag" title="แผงที่ไม่ได้ต่อกับ run จริงใช้ข้อมูลตัวอย่าง">SAMPLE DATA</span>
              <span className={`run-badge ${officeTone}`}>{officeLabel.replace("● ", "").toUpperCase()}</span>
            </div>
          </section>

          <section className="preset-bar">
            <strong>Workflow Preset</strong>
            <select className="select" value={preset} onChange={(event) => setPreset(event.target.value)} aria-label="Workflow preset">
              {PRESETS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <span className="chip green solid">{enabledCount} / {ROLES.length} Agents</span>
            <button type="button" className="mini-btn cyan" onClick={() => setTeamModal(true)}>♙ Configure Team</button>
            <button type="button" className="mini-btn">⑂ Workflow</button>
          </section>

          <section className="panel office-window">
            <header className="panel-head">
              <span className="panel-icon">▦</span>
              <h2>Virtual Office — Floor 1</h2>
              <span className={`live ${officeTone}`}>{officeLabel}</span>
              <div className="panel-right office-tools">
                <button type="button" className="mini-btn">✉ Agent Chat</button>
                <button type="button" className="mini-btn">▣ Inbox ({awaiting ? 1 : 0})</button>
              </div>
            </header>
            <div className="office-floor">
              {roster.map(({ role, agent }) => {
                const skipped = isSkipped(agent);
                const status = agent?.status ?? "idle";
                const color = agent?.color ?? "#64748b";
                const model = agent ? modelForRole(agent.role) : undefined;
                return (
                  <article
                    className={`desk ${skipped ? "skipped" : status}`}
                    key={role}
                    style={{ "--agent-color": color } as CSSProperties}
                    title={agent?.task}
                  >
                    <div className="desk-head">
                      <span className="dot" style={{ background: skipped ? "#475569" : status === "working" ? "#4ade80" : color }} />
                      {role}
                      {model && !skipped && <span className="desk-model">{model}</span>}
                    </div>
                    <PixelDesk role={role} color={color} status={status} skipped={skipped} />
                    <span className={`desk-status ${skipped ? "skipped" : status}`}>
                      {skipped ? "SKIPPED" : statusLabel[status].toUpperCase()}
                    </span>
                  </article>
                );
              })}
              {extras.map((agent) => (
                <article
                  className={`desk ${agent.status}`}
                  key={agent.id}
                  style={{ "--agent-color": agent.color } as CSSProperties}
                  title={agent.task}
                >
                  <div className="desk-head">
                    <span className="dot" style={{ background: agent.color }} />
                    {agent.name} · {agent.role}
                    <button
                      type="button"
                      className="remove-agent"
                      onClick={() => removeAgent(agent.id)}
                      aria-label={`ลบ ${agent.name}`}
                      title={`ลบ ${agent.name} ออกจากทีม`}
                    >
                      ✕
                    </button>
                  </div>
                  <PixelDesk role={agent.role} color={agent.color} status={agent.status} skipped={false} />
                  <span className={`desk-status ${agent.status}`}>{statusLabel[agent.status].toUpperCase()}</span>
                </article>
              ))}
            </div>
            {awaiting && run?.review && (
              <div className="approval-card">
                <div className="approval-title">⏸ Claude Code หยุดรออยู่ — ตรวจ Architecture ก่อนอนุมัติให้เขียนโค้ด</div>
                <pre>{run.review.architecture}</pre>
                <pre>{run.review.openapi}</pre>
              </div>
            )}
            <div className="office-actions">
              <button
                type="button"
                className={!run && !armed ? "primary" : undefined}
                onClick={armed ? stopFollowing : startFollowing}
              >
                {armed ? "Stop Following" : "Follow Run"}
              </button>
              <button type="button" className="primary" onClick={() => setRunning((value) => !value)} disabled={!!run}>
                {running ? "Ⅱ Pause All" : "▶ Resume All"}
              </button>
              <button
                type="button"
                className={awaiting ? "approve" : "approve-idle"}
                onClick={run ? () => void decide("approve") : approveWorkflow}
                disabled={run ? !awaiting || deciding : approved}
              >
                {!run && approved ? "✓ Approved" : "✓ Approve"}
              </button>
              <button
                type="button"
                className={awaiting ? "reject" : "reject-idle"}
                onClick={() => void decide("reject")}
                disabled={!run || !awaiting || deciding}
              >
                ✕ Reject
              </button>
              <button type="button" onClick={resetDemo}>⟳ Reset</button>
            </div>
          </section>

          <div className="row-2">
            <RequirementsPanel />
            <Panel icon="▤" title="Live Feed" right={<span className="muted">{run ? `Run: ${run.runId}` : "Run: — (mock)"}</span>}>
              <div className="feed">
                {feed.length === 0 && <div className="feed-empty">กำลังรอสถานะแรกจาก Claude Code...</div>}
                {feed.map((activity) => (
                  <div className="feed-row" key={activity.id}>
                    <span className={`feed-dot ${activity.tone}`} />
                    <span className="feed-time">{activity.time}</span>
                    <span className="feed-agent">{activity.agent}</span>
                    <span className="feed-message">{activity.message}</span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <div className="row-3">
            <ArtifactsPanel />
            <TaskBoardPanel />
          </div>
        </main>

        <aside className="col-stats">
          <Panel icon="▥" title="STATS">
            <div className="stat-grid">
              <div className="stat-card blue">
                <div className="stat-icon">♙</div>
                <div>
                  <div className="stat-label">Total Agents</div>
                  <div className="stat-value">{stats.total}</div>
                </div>
              </div>
              <div className="stat-card green">
                <div className="stat-icon">⚡</div>
                <div>
                  <div className="stat-label">Working</div>
                  <div className="stat-value">{stats.working}</div>
                </div>
              </div>
              <div className="stat-card amber">
                <div className="stat-icon">◷</div>
                <div>
                  <div className="stat-label">Idle</div>
                  <div className="stat-value">{stats.idle}</div>
                </div>
              </div>
              <div className="stat-card purple">
                <div className="stat-icon">▥</div>
                <div>
                  <div className="stat-label">Tokens Used</div>
                  <div className="stat-value small">{stats.tokens === null ? "—" : stats.tokens.toLocaleString()}</div>
                </div>
              </div>
            </div>
            <div className="mock-box">
              <strong>{run ? "Real Run" : "Demo Mode"}</strong>
              <p>
                {run
                  ? "สถานะมาจากรอบที่ Claude Code กำลังรัน (ไฟล์ .agent-office/state.json)"
                  : "หน้านี้อ่านสถานะอย่างเดียว ไม่ได้รันหรือสั่ง agent เอง — กด Follow Run เมื่อไหร่ถึงเริ่มตามรอบที่กำลังรัน"}
              </p>
              {stats.cost !== null && <p>ค่าใช้จ่ายจริง: ${stats.cost.toFixed(4)}</p>}
              {runError && <pre className="run-error">{runError}</pre>}
            </div>
          </Panel>
          <ProjectOverviewPanel project={project} requirement={requirement} />
          <RequirementIntakePanel projectId={project.id} requirement={requirement} onSaved={setRequirement} />
        </aside>

        <aside className="col-features">
          <VersionControlPanel />
          <AgentChatPanel />
          <KnowledgePanel />
          <TestLoopPanel />
          <GitPanel />
        </aside>
      </div>

      {teamModal && (
        <TeamConfigModal projectId={project.id} onClose={() => setTeamModal(false)} onSaved={applyTeam} />
      )}
    </div>
  );
}
