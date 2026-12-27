"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import type { ProjectInfo, RequirementInfo, TeamRole } from "@/data/projects";
import { activeOf, applyRun, liveWorkflow, runActivities, type ProjectRunIndex, type RunSnapshot } from "@/data/run";
import type { Agent } from "@/data/types";
import { followRunBlocker, validReadiness, type ReadinessResponse } from "@/data/readiness-response";
import "./office.css";
import { Panel, ProjectOverviewPanel, RequirementHistory, RequirementIntakePanel } from "./Panels";
import { PixelCorner, PixelDesk, PixelFace } from "./PixelScene";
import { TeamConfigModal } from "./TeamConfigModal";
import { TopBar } from "./TopBar";
import { WorkflowCanvas } from "./WorkflowCanvas";

const STATUS_LABEL = {
  working: "Working",
  idle: "Idle",
  completed: "Done",
  error: "Failed",
};

const STALL_MS = 30 * 60_000;
const HEARTBEAT_STALL_MS = 20_000;
const RUN_POLL_MS = 700;
const IDLE_CHECK_MS = 20_000;
const STARTUP_GRACE_MS = 30_000;
const runClock = new Intl.DateTimeFormat("th-TH", { dateStyle: "short", timeStyle: "short" });

type SaveMarkdownPicker = (options: {
  suggestedName: string;
  startIn: "downloads";
  types: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<FileSystemFileHandle>;

function toAgent(member: TeamRole): Agent {
  return {
    id: member.key,
    name: member.name,
    role: member.role,
    status: "idle",
    task: "",
    color: member.color,
  };
}

export function AgentOffice({ project, openTeamConfig = false, onProjectSaved }: {
  project: ProjectInfo;
  openTeamConfig?: boolean;
  onProjectSaved?: (project: ProjectInfo) => void;
}) {
  const [workflow, showWorkflow] = useState(false);
  const [workflowDirty, setWorkflowDirty] = useState(false);
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [readinessError, setReadinessError] = useState("");
  const [checking, setChecking] = useState(true);
  const readinessRequest = useRef<AbortController | null>(null);
  const [team, setTeam] = useState<TeamRole[] | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [requirement, setRequirement] = useState<RequirementInfo | null>(null);
  const [requirementError, setRequirementError] = useState<string | null>(null);
  const [teamModal, setTeamModal] = useState(openTeamConfig);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [run, setRun] = useState<RunSnapshot | null>(null);
  const [runIndex, setRunIndex] = useState<ProjectRunIndex | null>(null);
  const [indexError, setIndexError] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [savingOutput, setSavingOutput] = useState(false);
  const [outputMessage, setOutputMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const progress = useRef({ signature: "", at: 0 });
  const followedId = useRef<string | undefined>(undefined);
  const requestedRun = useRef(false);
  const requirementRequest = useRef(0);

  const projectId = encodeURIComponent(project.id);
  const projectQuery = `projectId=${projectId}`;
  const runId = run?.runId;
  const runState = run?.state;
  const baOutput = run?.baOutput ?? runIndex?.latestBaOutput;
  const runFinished = runState?.finished ?? false;
  const following = !!runId && !runFinished;
  const awaiting = !!runState?.awaitingApproval && !runFinished && !runError;

  const refreshReadiness = useCallback(async (invalidate = false) => {
    if (readinessRequest.current && !invalidate) return;
    readinessRequest.current?.abort();
    const controller = new AbortController();
    readinessRequest.current = controller;
    if (invalidate) setChecking(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/readiness`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.code === "SNAPSHOT_CHANGED" ? "Snapshot changed · Refresh Readiness" :
          error?.code === "INVALID_WORKFLOW" ? "Invalid Workflow Configuration" : "Readiness validation failed");
      }
      const data: unknown = await response.json();
      if (!validReadiness(data, project.id)) throw new Error("Invalid readiness response");
      if (controller.signal.aborted) return;
      setReadiness(previous => previous?.snapshotId === data.snapshotId ? previous : data);
      setReadinessError("");
    } catch (error) {
      if (!controller.signal.aborted) {
        setReadiness(null);
        setReadinessError(error instanceof Error ? error.message : "Readiness validation failed");
      }
    } finally {
      if (readinessRequest.current === controller) {
        readinessRequest.current = null;
        setChecking(false);
      }
    }
  }, [project.id, projectId]);

  useEffect(() => {
    void refreshReadiness(true);
    const visible = () => { if (!document.hidden) void refreshReadiness(true); };
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      readinessRequest.current?.abort();
      readinessRequest.current = null;
    };
  }, [refreshReadiness]);

  const applyTeam = useCallback((roles: TeamRole[]) => {
    setTeam(roles);
    setTeamError(null);
  }, []);

  const refreshRunIndex = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/run?${projectQuery}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const index = await response.json() as ProjectRunIndex;
      if (signal?.aborted) return;
      setRunIndex(index);
      setIndexError(false);
      return index;
    } catch {
      if (!signal?.aborted) setIndexError(true);
    }
  }, [projectQuery]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/${encodeURIComponent(project.id)}/team`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`โหลดการตั้งค่าทีมไม่ได้ (HTTP ${response.status})`);
        const data = (await response.json()) as { roles: TeamRole[] };
        if (!cancelled) applyTeam(data.roles);
      })
      .catch((error: Error) => {
        if (!cancelled) setTeamError(error.message);
      });
    return () => { cancelled = true; };
  }, [project.id, applyTeam]);

  const refreshRequirement = useCallback((signal?: AbortSignal) => {
    const request = ++requirementRequest.current;
    return fetch(`/api/projects/${projectId}/requirement`, { cache: "no-store", signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`อ่าน requirement ไม่ได้ (HTTP ${response.status})`);
        const data = (await response.json()) as { requirement: RequirementInfo };
        if (!signal?.aborted && request === requirementRequest.current) {
          setRequirement(data.requirement);
          setRequirementError(null);
        }
      })
      .catch((error: Error) => {
        if (!signal?.aborted && request === requirementRequest.current) setRequirementError(error.message);
      });
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    void refreshRequirement(controller.signal);
    return () => controller.abort();
  }, [refreshRequirement]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { cache: "no-store", signal: controller.signal } as const;

    async function loadLatestResult() {
      const index = await refreshRunIndex(controller.signal);
      const latest = index?.runs[0];
      if (!latest || requestedRun.current) return;
      try {
        const response = await fetch(`/api/run/${encodeURIComponent(latest.runId)}?${projectQuery}`, options);
        if (!response.ok) return;
        const snapshot = await response.json() as RunSnapshot;
        if (!controller.signal.aborted && !requestedRun.current && snapshot.state) {
          if (!snapshot.state.finished) followedId.current = snapshot.runId;
          setRun((current) => current ?? snapshot);
          setRunError(snapshot.state.error ?? null);
        }
      } catch {
        // Follow Run remains available when the latest result cannot be loaded.
      }
    }

    void loadLatestResult();
    return () => controller.abort();
  }, [projectQuery, refreshRunIndex]);

  useEffect(() => {
    let cancelled = false;
    let hasState = false;
    let timer: number;
    let lastCheck = Date.now();

    const controller = new AbortController();
    const poll = async () => {
      if (!runId || runFinished) {
        if (!document.hidden) await refreshReadiness();
        if (!cancelled) timer = window.setTimeout(poll, IDLE_CHECK_MS);
        return;
      }
      try {
        const response = await fetch(`/api/run/${runId}?${projectQuery}`, { cache: "no-store", signal: controller.signal });
        if (response.status === 404 && !hasState && Date.now() - progress.current.at < STARTUP_GRACE_MS) return;
        if (!response.ok) throw new Error(`อ่านสถานะรอบงานไม่ได้ (HTTP ${response.status})`);
        const data = (await response.json()) as RunSnapshot;
        if (cancelled || followedId.current !== runId || data.runId !== runId) return;
        hasState ||= !!data.state;
        const finished = data.state?.finished === true;

        const signature = `${data.state?.stages.length ?? -1}:${data.state ? activeOf(data.state).map((item) => item.name).join(",") : ""}:${data.state?.awaitingApproval}:${finished}:${data.state?.error ?? ""}:${data.outputs?.length ?? 0}`;
        if (signature !== progress.current.signature) {
          progress.current = { signature, at: Date.now() };
          void refreshReadiness(true);
          lastCheck = Date.now();
        } else if (!document.hidden && Date.now() - lastCheck >= IDLE_CHECK_MS) {
          void refreshReadiness();
          lastCheck = Date.now();
        }
        setRun(data);

        let issue = data.state?.error ?? null;
        if (!issue && data.state?.awaitingApproval && Date.now() - (data.updatedAt ?? 0) > HEARTBEAT_STALL_MS) {
          issue = `ไม่มี heartbeat จากรอบที่รออนุมัติเกิน ${HEARTBEAT_STALL_MS / 1000} วินาที`;
        } else if (!issue && !data.state?.finished && !data.state?.awaitingApproval && Date.now() - progress.current.at > STALL_MS) {
          issue = `ไม่มีการอัปเดตสถานะนานเกิน ${STALL_MS / 60_000} นาที`;
        }
        setRunError(issue);
        if (finished) void refreshRunIndex();
      } catch (error) {
        if (!cancelled && followedId.current === runId) {
          setRunError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, RUN_POLL_MS);
      }
    };

    if (runId && !runFinished) void poll();
    else timer = window.setTimeout(poll, IDLE_CHECK_MS);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [projectQuery, refreshRunIndex, refreshReadiness, runId, runFinished]);

  function viewRun(id: string) {
    requestedRun.current = true;
    followedId.current = id;
    progress.current = { signature: "", at: Date.now() };
    setStartError(null);
    setRunError(null);
    setDecisionError(null);
    setOutputMessage(null);
    setRun({ runId: id, state: null });
  }

  async function followRun() {
    if (starting || startBlocker) return;
    if (activeRun) {
      setStarting(true);
      try {
        const response = await fetch(`/api/run/${encodeURIComponent(activeRun)}?${projectQuery}`, { cache: "no-store" });
        const current = response.ok ? await response.json() as RunSnapshot : null;
        if (current?.runId === activeRun && current.state?.finished === false && !current.state.error) {
          viewRun(activeRun);
        } else {
          void refreshReadiness(true);
          void refreshRunIndex();
        }
      } catch {
        setStartError("ตรวจสอบรอบงานปัจจุบันไม่สำเร็จ");
      } finally {
        setStarting(false);
      }
      return;
    }
    requestedRun.current = true;
    setStarting(true);
    setStartError(null);
    setRunError(null);
    setDecisionError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await response.json().catch(() => null)) as { runId?: string; error?: string } | null;
      if (!response.ok || !data?.runId) {
        throw new Error(data?.error ?? `เริ่มรอบงานไม่ได้ (HTTP ${response.status})`);
      }

      viewRun(data.runId);
      void refreshRunIndex();
      void refreshRequirement();
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  }

  function stopFollowing() {
    followedId.current = undefined;
    setRun(null);
    setRunError(null);
    setDecisionError(null);
    setOutputMessage(null);
    void refreshRunIndex();
  }

  async function saveBaOutput(event: MouseEvent<HTMLAnchorElement>) {
    const output = baOutput;
    const picker = (window as Window & { showSaveFilePicker?: SaveMarkdownPicker }).showSaveFilePicker;
    if (!output || typeof picker !== "function") return;

    event.preventDefault();
    if (savingOutput) return;
    setSavingOutput(true);
    setOutputMessage(null);
    try {
      let file: FileSystemFileHandle;
      try {
        file = await picker.call(window, {
          suggestedName: output.file,
          startIn: "downloads",
          types: [{ description: "Markdown", accept: { "text/markdown": [".md"] } }],
        });
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "AbortError") throw error;
        if (!error.message.includes("Intercepted by Page.setInterceptFileChooserDialog")) return;

        const response = await fetch(output.downloadUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const saved = await response.json() as { file?: string; error?: string };
        if (!response.ok || !saved.file) throw new Error(saved.error ?? `HTTP ${response.status}`);
        setOutputMessage({ text: `บันทึก ${saved.file} ในโฟลเดอร์ Downloads แล้ว` });
        return;
      }
      const response = await fetch(output.downloadUrl, { cache: "no-store" });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      await response.body.pipeTo(await file.createWritable());
      setOutputMessage({ text: `บันทึก ${file.name} แล้ว` });
    } catch (error) {
      setOutputMessage({
        text: `บันทึกไฟล์ไม่ได้ ${error instanceof Error ? error.message : String(error)}`,
        error: true,
      });
    } finally {
      setSavingOutput(false);
    }
  }

  async function decide(decision: "approve" | "reject") {
    if (!runId || !awaiting) return;
    setDeciding(true);
    setDecisionError(null);
    try {
      const response = await fetch(`/api/run/${runId}/approval?${projectQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok && response.status !== 409) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `ส่งการตัดสินใจไม่สำเร็จ (HTTP ${response.status})`);
      }
      if (followedId.current === runId) progress.current = { signature: "", at: Date.now() };
      void refreshReadiness(true);
    } catch (error) {
      if (followedId.current === runId) setDecisionError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeciding(false);
    }
  }

  const activeStages = runState ? activeOf(runState) : [];
  const recordedStages = runState?.stages ?? [];
  const reportedRoles = new Set([...recordedStages, ...activeStages].map((stage) => stage.role));
  const availableReadiness = readinessError ? null : readiness;
  const activeRun = readiness?.activeRun ?? (readinessError || checking
    ? runIndex?.runs.find(entry => entry.status === "Running" || entry.status === "Waiting for approval")?.runId
    : undefined);
  const startBlocker = activeRun ? "" : followRunBlocker(readiness, workflowDirty, checking || !team,
    !!readinessError || !!teamError);
  const officeAgents = (team ?? []).map((member) => {
    const agent = toAgent(member);
    const info = availableReadiness?.agentReadiness[member.key];
    return {
      ...(runState ? applyRun(agent, runState) : agent),
      model: member.model,
      enabled: info?.enabled ?? member.enabled,
      reported: reportedRoles.has(member.role),
      readiness: info,
      hint: info?.details || (readinessError ? "Readiness validation failed" : "Checking readiness"),
    };
  });
  const usage = run?.usage;
  const enabledAgents = officeAgents.filter((agent) => agent.enabled);
  const teamStatus = enabledAgents;
  const feed = runState ? runActivities(runState) : [];
  const steps = runState ? liveWorkflow(runState) : [];
  const workingCount = new Set(activeStages.map((stage) => stage.role)).size;
  const completedCount = recordedStages.filter((stage) => stage.status === "completed").length;
  const tokens = usage && usage.executions > 0 ? (
    usage.totalInputTokens + usage.totalOutputTokens + usage.totalCacheReadInputTokens + usage.totalCacheCreationInputTokens
  ) : null;
  const runFailed = !!runState?.error || runState?.result?.passed === false;
  const runTone = starting ? "paused" : startError || runError || runFailed ? "stopped" : runFinished ? "finished" : awaiting ? "waiting" : runState ? "running" : "paused";
  const runLabel = {
    stopped: runFailed ? "Run failed" : startError ? "Could not start" : "Run status unavailable",
    finished: "Finished",
    waiting: "Waiting for approval",
    running: "Running",
    paused: starting || runId ? "Starting run" : "Not following",
  }[runTone];
  const teamMessage = teamError ?? (team ? "ยังไม่มี Agent ที่เปิดใช้งาน" : "กำลังโหลดการตั้งค่าทีม...");

  return (
    <div className="desktop office-desktop">
      <TopBar active="dashboard" projectView>
        <Link href="/" className="project-select" title="กลับไปหน้ารวมโปรเจกต์">▣ {project.name}</Link>
      </TopBar>

      <div className="dashboard">
        <aside className="col-left">
          <Panel icon="♙" title={team ? `TEAM STATUS (${teamStatus.length})` : "TEAM"}>
            <div className="team-list">
              {teamStatus.length === 0 && <p className="office-note">{teamMessage}</p>}
              {teamStatus.map((agent) => {
                const stats = usage?.perAgent[agent.id];
                const cache = (stats?.cacheRead ?? 0) + (stats?.cacheCreate ?? 0);
                const total = stats && stats.input + stats.output + cache;
                return (
                  <div className="agent-row" key={agent.id}>
                    <PixelFace role={agent.role} color={agent.color} />
                    <div className="agent-copy">
                      <div className="agent-name">{agent.role}</div>
                      <div className="agent-role" title={agent.model}>
                        {agent.name}
                        <span className="agent-model"> · {agent.model}</span>
                      </div>
                    </div>
                    <span className={`status ${agent.status}`} title={agent.hint}>
                      {agent.reported ? STATUS_LABEL[agent.status] : agent.readiness?.readinessStatus ?? "—"}
                    </span>
                    <div className="agent-usage">
                      <strong>{total?.toLocaleString() ?? "—"} tokens</strong>
                      {stats ? (
                        <span>In {stats.input.toLocaleString()} · Out {stats.output.toLocaleString()}{cache > 0 && ` · Cache ${cache.toLocaleString()}`}</span>
                      ) : agent.status === "working" ? <span>รอผลจากตัวรัน</span> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel icon="⑂" title="WORKFLOW">
            {steps.length > 0 ? (
              <div className="mini-workflow">
                {steps.map((step, index) => (
                  <div className="mini-step" key={`${step.name}-${index}`}>
                    <span className={`check ${step.failed ? "failed" : step.done ? "done" : step.active ? "active" : ""}`}>
                      {step.failed ? "✕" : step.done ? "✓" : step.active ? "●" : ""}
                    </span>
                    <span>{step.name}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="office-note">ยังไม่มีขั้นตอนของรอบที่เปิดอยู่</p>
            )}
          </Panel>

          <Panel icon="▷" title="Run History">
            {indexError && <p className="office-note" role="alert">โหลดประวัติรอบงานไม่ได้</p>}
            {runIndex?.runs.length ? (
              <ul className="run-history">
                {runIndex.runs.map((entry) => (
                  <li key={entry.runId}>
                    <button
                      type="button"
                      className="run-history-entry"
                      title={entry.runId}
                      aria-current={entry.runId === runId ? "true" : undefined}
                      disabled={starting}
                      onClick={() => viewRun(entry.runId)}
                    >
                      <span>
                        {entry.stage ?? "Run"}
                        <time dateTime={new Date(entry.updatedAt).toISOString()}>{runClock.format(entry.updatedAt)}</time>
                      </span>
                      <span className="run-history-status">{entry.status ?? "—"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : !indexError && (
              <p className="office-note">{runIndex ? "ยังไม่มีรอบงาน" : "กำลังโหลดประวัติ…"}</p>
            )}
          </Panel>
          <PixelCorner />
        </aside>

        <main className="col-main">
          <section className="project-card">
            <div className="project-title">
              <h1>Project: {project.name}</h1>
              {project.description && <p>{project.description}</p>}
            </div>
            <dl className="run-metrics">
              <div><dt>Agents</dt><dd>{enabledAgents.length}</dd></div>
              <div><dt>Working</dt><dd>{workingCount}</dd></div>
              <div><dt>Completed</dt><dd>{completedCount}</dd></div>
              <div><dt>Tokens</dt><dd>{tokens?.toLocaleString() ?? "—"}</dd></div>
            </dl>
          </section>

          <section className="panel office-window">
            <header className="panel-head">
              <div className="wf-tabs" role="tablist" aria-label="Project view">
                <button role="tab" aria-selected={!workflow} onClick={() => showWorkflow(false)}>
                  <span className="panel-icon" aria-hidden="true">▦</span> Virtual Office
                </button>
                <button role="tab" aria-selected={workflow} onClick={() => showWorkflow(true)}>
                  Workflow{workflowDirty ? " •" : ""}
                </button>
              </div>
              <div className="panel-right">
                <span role="status" className={`run-badge ${runTone}`}>{runLabel}</span>
                <button type="button" className="mini-btn cyan" onClick={() => setTeamModal(true)}>♙ Configure Team</button>
              </div>
            </header>
            <div role="tabpanel" hidden={!workflow}>
              <WorkflowCanvas projectId={project.id} team={(team ?? []).map(member => ({
                ...member, enabled: availableReadiness?.agentReadiness[member.key]?.enabled ?? member.enabled,
              }))} state={runState} visible={workflow}
                readiness={availableReadiness} onDirty={dirty => {
                  setWorkflowDirty(dirty);
                  if (!dirty) void refreshReadiness(true);
                }} />
            </div>
            {!workflow && officeAgents.length > 0 && (
              <div className="office-floor">
                {enabledAgents.map((agent) => {
                  const disabled = !agent.enabled && agent.status !== "working";
                  const appearance = disabled ? "skipped" : agent.status;
                  const color = disabled ? "#8295a9" : agent.color;
                  const label = disabled ? "Disabled" : agent.reported ? STATUS_LABEL[agent.status]
                    : agent.readiness?.readinessStatus ?? "—";
                  return (
                    <article
                      className={`desk ${appearance}`}
                      key={agent.id}
                      style={{ "--agent-color": color } as CSSProperties}
                      title={[agent.task || agent.name, agent.hint].join("\n")}
                    >
                      <div className="desk-head">
                        <span className="dot" style={{ background: agent.status === "working" ? "#4ade80" : color }} />
                        {agent.role}
                        <span className="desk-model">{agent.model}</span>
                      </div>
                      <PixelDesk role={agent.role} color={color} status={agent.status} skipped={disabled} />
                      <span className={`desk-status ${appearance}`}>{label}</span>
                    </article>
                  );
                })}
              </div>
            )}
            {awaiting && (
              <div className="approval-card">
                <div className="approval-title">ตรวจ Requirement และ Acceptance Criteria ก่อนเริ่มออกแบบ</div>
                {run?.baOutput && (
                  <a className="mini-btn cyan" href={run.baOutput.url + "&preview=1"} target="_blank" rel="noreferrer">
                    อ่านเอกสาร BA รอบนี้
                  </a>
                )}
              </div>
            )}
            <div className="office-actions">
              <button
                type="button"
                className={following ? undefined : "primary"}
                onClick={following ? stopFollowing : () => void followRun()}
                title={following ? "Stop Following" : startBlocker || (activeRun ? "Follow Run" : undefined)}
                disabled={starting || (!following && !!startBlocker)}
              >
                {following ? "Stop Following" : starting ? "Starting..." : runFinished && !activeRun ? "Start New Run" : "Follow Run"}
              </button>
              {!following && startBlocker && <span title={startBlocker}>{readinessError || startBlocker.split("\n")[0]}</span>}
              {awaiting && (
                <>
                  <button type="button" className="approve" onClick={() => void decide("approve")} disabled={deciding || !run?.baOutput}>✓ Approve</button>
                  <button type="button" className="reject" onClick={() => void decide("reject")} disabled={deciding}>✕ Reject</button>
                </>
              )}
              {runId && <code className="run-reference" title={runId}>{runId}</code>}
              {usage?.totalCostUsd != null && <span>${usage.totalCostUsd.toFixed(4)}</span>}
            </div>
            {!run && (
              <p className="office-note">Follow Run จะเริ่มรอบจาก requirement.md หรือติดตามรอบของโปรเจกต์นี้ที่กำลังทำงานอยู่</p>
            )}
            {startError && <p className="run-error" role="alert">{startError}</p>}
            {readinessError && (following || activeRun) &&
              <p className="run-error" role="alert">ตรวจสอบความพร้อมไม่สำเร็จ</p>}
            {runError && <p className="run-error" role="alert">{runError}</p>}
            {decisionError && <p className="run-error" role="alert">{decisionError}</p>}
          </section>

          <div className="office-updates">
            <Panel icon="▤" title="Live Feed">
              {feed.length > 0 ? (
                <div className="feed">
                  {feed.map((activity) => (
                    <div className="feed-row" key={activity.id}>
                      <span className={`feed-dot ${activity.tone}`} />
                      <span className="feed-time">{activity.time}</span>
                      <span className="feed-agent">{activity.agent}</span>
                      {activity.duration && <span className="feed-duration">{activity.duration}</span>}
                      <span className="feed-message">{activity.message}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="office-note">ยังไม่มีเหตุการณ์ของรอบที่เปิดอยู่</p>
              )}
            </Panel>
            <Panel icon="▤" title="Artifacts">
              {run?.outputs?.map((output) => (
                <div className="ba-output" key={output.url}>
                  <div><div className="ba-output-file">{output.file}</div><small>{output.role} · {output.stage}</small></div>
                  <a className="mini-btn cyan" href={output.url} target="_blank" rel="noreferrer">เปิดไฟล์</a>
                </div>
              ))}
              {baOutput ? (
                <>
                  <div className="ba-output">
                    <div>
                      <div className="ba-output-file">{baOutput.file}</div>
                      <small className="artifact-run" title={baOutput.runId}>
                        {baOutput.runId === runId ? "BA Output ของรอบที่เปิดอยู่" : "BA Output ล่าสุด"}
                      </small>
                    </div>
                    <div className="ba-output-actions">
                      <a className="mini-btn cyan" href={baOutput.url + "&preview=1"} target="_blank" rel="noreferrer">อ่านเอกสาร BA</a>
                      <a
                        className="mini-btn"
                        href={baOutput.downloadUrl}
                        download={baOutput.file}
                        onClick={(event) => void saveBaOutput(event)}
                        aria-disabled={savingOutput}
                      >
                        {savingOutput ? "Saving..." : "Download"}
                      </a>
                    </div>
                  </div>
                  {outputMessage && (
                    <p className={outputMessage.error ? "run-error" : "office-note"} role={outputMessage.error ? "alert" : "status"}>
                      {outputMessage.text}
                    </p>
                  )}
                </>
              ) : (
                <p className="office-note">{runIndex ? "ยังไม่มีไฟล์ผลลัพธ์จาก BA" : indexError ? "โหลดไฟล์ผลลัพธ์ไม่ได้" : "กำลังโหลดไฟล์ผลลัพธ์…"}</p>
              )}
            </Panel>
          </div>
        </main>

        <aside className="col-details">
          <RequirementIntakePanel
            projectId={project.id}
            requirement={requirement}
            loadError={requirementError}
            onSaved={(saved) => {
              requirementRequest.current += 1;
              setRequirement(saved);
              void refreshReadiness(true);
              setRequirementError(null);
            }}
          />
          <RequirementHistory projectId={project.id} requirement={requirement} />
          <ProjectOverviewPanel
            project={project}
            onSaved={onProjectSaved}
            requirement={requirement}
            baDocument={runIndex?.projectBaDocument}
            agentFolders={runIndex?.projectAgentFolders}
          />
        </aside>
      </div>

      {teamModal && (
        <TeamConfigModal projectId={project.id} onClose={() => setTeamModal(false)} onSaved={roles => {
          applyTeam(roles);
          void refreshReadiness(true);
        }} />
      )}
    </div>
  );
}
