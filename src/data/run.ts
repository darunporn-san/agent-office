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
}

export type { UsageSummary };

const RUNNER_ROLES = ["BA", "SA", "Backend", "Frontend", "Reviewer", "Tester"];

const clock = (iso: string) => new Date(iso).toLocaleTimeString("th-TH", { hour12: false });

export function activeOf(state: RunState): ActiveStage[] {
  return state.active ?? (state.current ? [state.current] : []);
}

export function applyRun(agent: Agent, state: RunState): Agent {
  if (!RUNNER_ROLES.includes(agent.role)) {
    return { ...agent, status: "idle", task: "ไม่ได้ใช้ใน workflow นี้" };
  }
  const working = activeOf(state).find((item) => item.role === agent.role);
  if (working) {
    return { ...agent, status: "working", task: `กำลังทำ ${working.name}` };
  }
  const mine = state.stages.filter((stage) => stage.role === agent.role);
  const last = mine[mine.length - 1];
  if (!last) {
    return { ...agent, status: "idle", task: state.finished ? "ไม่ได้ทำงานในรอบนี้" : "รอถึงคิว" };
  }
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
  owner: string;
  done: boolean;
  active?: boolean;
  failed?: boolean;
}

export function liveWorkflow(state: RunState): LiveStep[] {
  const active = activeOf(state);
  const has = (prefix: string) => state.stages.some((stage) => stage.name.startsWith(prefix));
  const running = (prefix: string) => active.some((item) => item.name.startsWith(prefix));
  const testing = has("06") || has("07") || has("08") || running("06") || running("07") || running("08");
  const approval = state.stages.find((stage) => stage.name === "02-approval");

  return [
    { name: "Requirement", owner: "BA", done: has("01"), active: running("01") },
    { name: "Architecture", owner: "SA", done: has("02-sa"), active: running("02") },
    {
      name: "Human Approval",
      owner: state.awaitingApproval ? "รอคุณตัดสินใจ" : "You",
      done: approval?.status === "completed" || has("03") || running("03"),
      failed: approval?.status === "failed",
      active: !!state.awaitingApproval,
    },
    {
      name: "Development",
      owner: "Backend + Frontend",
      done: has("03") && has("04") && !running("03") && !running("04"),
      active: running("03") || running("04"),
    },
    { name: "Code Review", owner: "Reviewer", done: has("05"), active: running("05") },
    {
      name: "Testing",
      owner: "Tester",
      done: !!state.result?.passed,
      failed: testing && !!state.result && !state.result.passed,
      active: testing && !state.result,
    },
    { name: "Deployment", owner: "ยังไม่มีในรอบนี้", done: false },
  ];
}