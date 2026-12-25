#!/usr/bin/env node
// อัปเดตสถานะรอบที่รันด้วย Claude Code ให้ Dashboard อ่าน: <runDir>/.agent-office/state.json
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const USAGE = `usage:
  agent-state.mjs init <runDir> [requirementPath]
  agent-state.mjs begin <runDir> <stage> <role>
  agent-state.mjs done <runDir> <stage> <role> <summary...> [--failed]
  agent-state.mjs wait-approval <runDir> [timeoutMinutes]
  agent-state.mjs finish <runDir> <pass|fail> <summary...>
  agent-state.mjs error <runDir> <message...>`;

const [command, runDirArg, ...args] = process.argv.slice(2);
if (!command || !runDirArg) {
  console.error(USAGE);
  process.exit(2);
}

const agentDir = path.join(path.resolve(runDirArg), ".agent-office");
const stateFile = path.join(agentDir, "state.json");
const approvalFile = path.join(agentDir, "approval.json");

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function load() {
  if (!existsSync(stateFile)) {
    console.error(`ยังไม่มีรอบนี้ (${stateFile}) ให้สั่ง init ก่อน`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(stateFile, "utf8"));
}

function save(state) {
  const temp = `${stateFile}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(state, null, 2), "utf8");
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(temp, stateFile);
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
      sleep(50);
    }
  }
}

function sync(state) {
  state.current = state.active[0] ?? null;
  return state;
}

function record(state, name, role, summary, status = "completed") {
  const startedAt = state.active.find((item) => item.name === name)?.startedAt;
  state.active = state.active.filter((item) => item.name !== name);
  state.stages.push({ name, role, status, summary, startedAt, at: new Date().toISOString() });
  sync(state);
}

function readDecision() {
  try {
    const parsed = JSON.parse(readFileSync(approvalFile, "utf8"));
    return parsed.decision === "approve" || parsed.decision === "reject" ? parsed.decision : null;
  } catch {
    return null;
  }
}

switch (command) {
  case "init": {
    if (existsSync(stateFile)) {
      console.error(`รอบนี้มีอยู่แล้ว: ${stateFile}`);
      process.exit(1);
    }
    mkdirSync(agentDir, { recursive: true });
    save({
      mode: "claude-code",
      startedAt: new Date().toISOString(),
      requirementPath: args[0] ? path.resolve(args[0]) : null,
      finished: false,
      awaitingApproval: false,
      active: [],
      current: null,
      stages: [],
    });
    console.log(`init ok: ${stateFile}`);
    break;
  }

  case "begin": {
    const [stage, role] = args;
    if (!stage || !role) throw new Error(USAGE);
    const state = load();
    const startedAt = state.active.find((item) => item.name === stage)?.startedAt ?? new Date().toISOString();
    state.active = [...state.active.filter((item) => item.name !== stage), { name: stage, role, startedAt }];
    save(sync(state));
    console.log(`begin ${stage} (${role})`);
    break;
  }

  case "done": {
    const failed = args.includes("--failed");
    const [stage, role, ...summary] = args.filter((arg) => arg !== "--failed");
    if (!stage || !role || summary.length === 0) throw new Error(USAGE);
    const state = load();
    record(state, stage, role, summary.join(" "), failed ? "failed" : "completed");
    save(state);
    console.log(`done ${stage} (${failed ? "failed" : "completed"})`);
    break;
  }

  case "wait-approval": {
    const timeoutMinutes = Number(args[0] ?? "30");
    rmSync(approvalFile, { force: true });
    let state = load();
    state.awaitingApproval = true;
    save(state);
    console.log(`รอการอนุมัติจาก Dashboard (ส่ง heartbeat ทุก 2 วินาที) pid=${process.pid}`);

    const deadline = Date.now() + timeoutMinutes * 60_000;
    let decision = null;
    let ticks = 0;
    while (Date.now() < deadline) {
      decision = readDecision();
      if (decision) break;
      sleep(500);
      ticks += 1;
      if (ticks % 4 === 0) save(load());
    }

    state = load();
    state.awaitingApproval = false;
    if (decision === "approve") {
      record(state, "01-approval", "Human", "อนุมัติ Requirement และ Acceptance Criteria แล้ว");
    } else {
      const reason =
        decision === "reject"
          ? "ไม่อนุมัติ Requirement — หยุดก่อนออกแบบ"
          : `หมดเวลารออนุมัติ Requirement (${timeoutMinutes} นาที)`;
      record(state, "01-approval", "Human", reason, "failed");
      state.result = { passed: false, summary: reason };
      state.finished = true;
      state.active = [];
      sync(state);
    }
    save(state);
    console.log(`DECISION=${decision ?? "timeout"}`);
    break;
  }

  case "finish": {
    const [outcome, ...summary] = args;
    if ((outcome !== "pass" && outcome !== "fail") || summary.length === 0) throw new Error(USAGE);
    const state = load();
    state.result = { passed: outcome === "pass", summary: summary.join(" ") };
    state.finished = true;
    state.awaitingApproval = false;
    state.active = [];
    save(sync(state));
    console.log(`finish ${outcome}`);
    break;
  }

  case "error": {
    if (args.length === 0) throw new Error(USAGE);
    const state = load();
    state.error = args.join(" ");
    state.finished = true;
    state.awaitingApproval = false;
    state.active = [];
    save(sync(state));
    console.log("error recorded");
    break;
  }

  default:
    console.error(USAGE);
    process.exit(2);
}
