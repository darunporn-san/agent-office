import type { Activity, Agent } from "./types";
import type { UsageSummary } from "@/lib/usage";

export interface RunStage {
  name: string;
  role: string;
  status: "completed" | "failed";
  summary: string;
  at: string;
}

export interface ActiveStage {
  name: string;
  role: string;
}

export interface RunState {
  mode?: string;
  finished: boolean;
  awaitingApproval?: boolean;
  error?: string;
  current?: ActiveStage | null;
  active?: ActiveStage[];
  stages: RunStage[];
  result?: { passed: boolean; summary: string };
}

export interface RunSnapshot {
  runId: string;
  state: RunState | null;
  updatedAt?: number;
  review?: { architecture: string; openapi: string };
  usage?: UsageSummary | null;
  baOutput?: BaOutput;
}

export interface BaOutput {
  runId: string;
  file: string;
  url: string;
  downloadUrl: string;
}

export interface RunHistoryEntry {
  runId: string;
  updatedAt: number;
  status?: "Running" | "Waiting for approval" | "Finished" | "Failed";
  stage?: string;
}

export interface ProjectRunIndex {
  runs: RunHistoryEntry[];
  latestBaOutput?: BaOutput;
  projectBaDocument?: string;
  projectAgentFolders?: Array<{ role: string; path: string }>;
}

export type { UsageSummary };

const clock = (iso: string) => new Date(iso).toLocaleTimeString("th-TH", { hour12: false });

export function activeOf(state: RunState): ActiveStage[] {
  return state.active ?? (state.current ? [state.current] : []);
}

export function applyRun(agent: Agent, state: RunState): Agent {
  const working = activeOf(state).find((item) => item.role === agent.role);
  if (working) {
    return { ...agent, status: "working", task: `กำลังทำ ${working.name}` };
  }
  const mine = state.stages.filter((stage) => stage.role === agent.role);
  const last = mine[mine.length - 1];
  if (!last) return agent;
  return {
    ...agent,
    status: last.status === "failed" ? "error" : "completed",
    task: last.summary,
  };
}

export function runActivities(state: RunState): Activity[] {
  const rows: Activity[] = state.stages.map((stage, index) => ({
    id: index + 1,
    agent: stage.role,
    message: `${stage.name}: ${stage.summary}`,
    time: clock(stage.at),
    tone: stage.status === "failed" ? "warning" : "success",
  }));

  if (state.awaitingApproval) {
    rows.push({
      id: rows.length + 1,
      agent: "Human",
      message: "รอคุณอนุมัติ architecture — กด Approve หรือ Reject (Claude Code หยุดรออยู่)",
      time: "ตอนนี้",
      tone: "warning",
    });
  }
  for (const item of activeOf(state)) {
    rows.push({
      id: rows.length + 1,
      agent: item.role,
      message: `${item.name}: กำลังทำงาน...`,
      time: "ตอนนี้",
      tone: "info",
    });
  }
  if (state.error) {
    rows.push({ id: rows.length + 1, agent: "Runner", message: state.error, time: "ตอนนี้", tone: "error" });
  } else if (state.result) {
    rows.push({
      id: rows.length + 1,
      agent: "Result",
      message: state.result.summary,
      time: "จบแล้ว",
      tone: state.result.passed ? "success" : "error",
    });
  }
  return rows.reverse();
}

export interface LiveStep {
  name: string;
  done: boolean;
  active?: boolean;
  failed?: boolean;
}

export function liveWorkflow(state: RunState): LiveStep[] {
  const steps: LiveStep[] = state.stages.map((stage) => ({
    name: stage.name,
    done: stage.status === "completed",
    failed: stage.status === "failed",
  }));
  steps.push(...activeOf(state).map((stage) => ({ name: stage.name, done: false, active: true })));
  if (state.awaitingApproval) steps.push({ name: "Human Approval", done: false, active: true });
  return steps;
}
