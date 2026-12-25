import type { Activity, Agent } from "./types";
import { qaById } from "./qa.ts";
import type { UsageSummary } from "@/lib/usage";

export interface RunStage {
  name: string;
  role: string;
  status: "completed" | "failed";
  summary: string;
  at: string;
  startedAt?: string;
}

export interface ActiveStage {
  name: string;
  role: string;
  startedAt?: string;
}

export interface RunState {
  startedAt?: string;
  workflow?: { configVersion: number; disabled: string[] };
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
  usage?: UsageSummary | null;
  baOutput?: BaOutput;
  outputs?: { file: string; url: string; role: string; stage: string }[];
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

function formatDuration(startedAt: string | undefined, endedAt: string | number): string | null {
  if (!startedAt) return null;
  const start = Date.parse(startedAt);
  const end = typeof endedAt === "number" ? endedAt : Date.parse(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const totalMinutes = Math.floor(Math.max(0, end - start) / 60_000);
  if (totalMinutes === 0) return "น้อยกว่า 1 นาที";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${totalMinutes.toLocaleString()} นาที`;
  return minutes === 0
    ? `${hours.toLocaleString()} ชม.`
    : `${hours.toLocaleString()} ชม. ${minutes.toLocaleString()} นาที`;
}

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
  const rows: Activity[] = state.stages.map((stage, index) => {
    const startedAt = stage.startedAt ?? (stage.name === "01-ba" ? state.startedAt : undefined);
    const duration = formatDuration(startedAt, stage.at);
    return {
      id: index + 1,
      agent: stage.role,
      message: `${stage.name}: ${stage.summary}`,
      ...(duration ? { duration: `ใช้เวลา ${duration}` } : {}),
      time: clock(stage.at),
      tone: stage.status === "failed" ? "warning" : "success",
    };
  });

  if (state.awaitingApproval) {
    rows.push({
      id: rows.length + 1,
      agent: "Human",
      message: "ตรวจ Requirement และ Acceptance Criteria จาก BA แล้วกด Approve หรือ Reject",
      time: "ตอนนี้",
      tone: "warning",
    });
  }
  for (const item of activeOf(state)) {
    const startedAt = item.startedAt ?? (item.name === "01-ba" ? state.startedAt : undefined);
    const duration = formatDuration(startedAt, Date.now());
    rows.push({
      id: rows.length + 1,
      agent: item.role,
      message: `${item.name}: กำลังทำงาน...`,
      ...(duration ? { duration: `ทำงานมา ${duration}` } : {}),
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

const stageLabels: Record<string, string> = {
  "01-ba": "BA · Requirement & AC",
  "01-approval": "Requirement Approval",
  "01-test-plan": "QA · เขียน Test Case",
  "01-ux-ui": "UX/UI · UI Spec",
  "02-sa": "SA · System Design",
  "03-backend": "Backend · API & Unit Test",
  "04-frontend": "Frontend · UI & Unit Test",
  "04-test-cases": "QA · Test Cases & Scripts",
  "05-review": "Integration / Review",
  "06-test": "QA · Test Execution",
  "07-regression": "Regression Test",
  "08-report": "QA · Test Report",
  "03-devops": "DevOps · Environment & CI",
  "qa-sign-off": "QA Sign-off",
};

function stageLabel(name: string): string {
  if (qaById.has(name)) return "QA · " + qaById.get(name)!.taskName;
  const base = name.replace(/-retry-\d+$/, "");
  if (base !== name) return `${stageLabels[base] ?? base} · รอบ ${Number(name.at(-1)) + 1}`;
  const fix = /^bug-fix-(frontend|backend)-(\d+)$/.exec(name);
  if (fix) return `Bug Fix · ${fix[1]} #${fix[2]}`;
  return stageLabels[name] ?? name;
}

export function liveWorkflow(state: RunState): LiveStep[] {
  const steps: LiveStep[] = state.stages.map((stage) => ({
    name: stageLabel(stage.name),
    done: stage.status === "completed",
    failed: stage.status === "failed",
  }));
  steps.push(...activeOf(state).map((stage) => ({ name: stageLabel(stage.name), done: false, active: true })));
  if (state.awaitingApproval) steps.push({ name: "Requirement Approval", done: false, active: true });
  return steps;
}
