import { readFile } from "node:fs/promises";
import path from "node:path";
import { agentDefinitionPath, artifactsDir, sharedRulesPath } from "./paths.ts";
import type { Handoff, RoleKey } from "./types.ts";

export interface ContextPacket {
  taskId: string;
  runId: string;
  requirementId: string;
  requirementVersion: string;
  agent: RoleKey;
  model: string;
  /** shared rules ที่ถูกโหลดจริง */
  sharedRules: string;
  /** role instructions จาก .claude/agents/<role>.md ที่ถูกโหลดจริง */
  roleInstructions: string;
  /** system prompt ที่ orchestrator ส่งให้ CLI (shared rules + role instructions) */
  systemPrompt: string;
  inputs: Record<string, unknown>;
  constraints: string[];
}

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
}

export interface BuildContextInput {
  role: RoleKey;
  runId: string;
  taskId: string;
  requirementId: string;
  requirementVersion: string;
  requirement: string;
  model: string;
  runDir: string;
  clarifications?: string;
  previousRequirements?: string;
  previousRequirementInput?: string;
  previousRequirementVersion?: string;
  handoffs: Record<string, Handoff>;
}

async function readArtifact(runDir: string, name: string): Promise<string | null> {
  try {
    return await readFile(path.join(artifactsDir(runDir), name), "utf8");
  } catch {
    return null;
  }
}

function artifactContent(handoffs: Record<string, Handoff>, name: string): string | null {
  for (const handoff of Object.values(handoffs)) {
    const found = handoff.artifacts.find((artifact) => artifact.name === name);
    if (found?.content !== undefined) return found.content;
  }
  return null;
}

export async function buildContext(input: BuildContextInput): Promise<ContextPacket> {
  const [sharedRules, roleRaw] = await Promise.all([
    readFile(sharedRulesPath(), "utf8"),
    readFile(agentDefinitionPath(input.role), "utf8"),
  ]);
  if (!sharedRules.trim()) {
    throw new Error(`shared rules ว่าง: ${sharedRulesPath()}`);
  }
  const roleInstructions = stripFrontmatter(roleRaw);
  if (!roleInstructions) {
    throw new Error(`agent definition ว่าง: ${agentDefinitionPath(input.role)}`);
  }
  // โหลด shared rules + role instructions เข้า system prompt จริง ไม่ใช่แค่เก็บใน context file
  const systemPrompt = [
    "# Shared Agent Rules",
    sharedRules.trim(),
    "",
    `# Role Instructions — ${input.role}`,
    roleInstructions,
  ].join("\n");

  const inputs: Record<string, unknown> = {};
  // BA/SA เป็น plan-only เสมอ: orchestrator ส่ง requirement/artifact ที่เกี่ยวข้องให้แล้ว
  // role ที่ต้องแก้ไฟล์ (backend/frontend/tester) จะใช้ tools เมื่อได้รับอนุมัติใน phase ถัดไป
  const isImplementer = ["backend", "frontend", "tester"].includes(input.role);
  if (input.role === "ba") {
    inputs.currentRequirement = input.requirement;
    if (input.clarifications) inputs.userClarifications = input.clarifications;
    if (input.previousRequirements) {
      inputs.previousRequirements = input.previousRequirements;
      inputs.requirementDelta = "เปรียบเทียบ requirement ปัจจุบันกับ previousRequirements และระบุ changes";
    }
    if (input.previousRequirementInput !== undefined) {
      inputs.previousRequirementInput = input.previousRequirementInput;
      inputs.previousRequirementVersion = input.previousRequirementVersion;
      inputs.requirementDelta = input.requirement === input.previousRequirementInput
        ? "ไฟล์ requirement ต้นทางของสองเวอร์ชันมีเนื้อหาเหมือนกัน ให้คงข้อกำหนดและ ID เดิมในรายงาน และระบุว่าไม่มีการเปลี่ยนแปลง"
        : "ตรวจไฟล์ต้นทาง previousRequirementInput เทียบ currentRequirement ใช้ previousRequirements เป็นรายงาน BA ฉบับฐาน ระบุข้อที่เพิ่ม แก้ และนำออกใน Requirement Changes พร้อม ID ที่เกี่ยวข้อง รักษา ID และข้อเดิมที่ไม่เปลี่ยน แล้วส่งรายงานฉบับเต็มล่าสุด";
    }
  } else {
    const requirementArtifact =
      artifactContent(input.handoffs, "requirements.json") ??
      (await readArtifact(input.runDir, "requirements.json"));
    if (requirementArtifact) inputs.requirements = requirementArtifact;
    if (input.role !== "sa") {
      const architecture =
        artifactContent(input.handoffs, "architecture.json") ??
        (await readArtifact(input.runDir, "architecture.json"));
      if (architecture) inputs.architecture = architecture;
      const plan =
        artifactContent(input.handoffs, "implementation-plan.json") ??
        (await readArtifact(input.runDir, "implementation-plan.json"));
      if (plan) inputs.implementationPlan = plan;
      const openapi =
        artifactContent(input.handoffs, "openapi.yaml") ??
        (await readArtifact(input.runDir, "openapi.yaml"));
      if (openapi) inputs.openapi = openapi;
    }
    for (const [taskId, handoff] of Object.entries(input.handoffs)) {
      inputs[`handoff:${taskId}`] = {
        agent: handoff.agent,
        status: handoff.status,
        summary: handoff.summary,
        artifacts: handoff.artifacts.map((artifact) => ({
          name: artifact.name,
          path: artifact.path,
          mediaType: artifact.mediaType,
        })),
        changedFiles: handoff.changedFiles,
        acceptanceCriteria: handoff.acceptanceCriteria,
        blockers: handoff.blockers,
      };
    }
  }

  return {
    taskId: input.taskId,
    runId: input.runId,
    requirementId: input.requirementId,
    requirementVersion: input.requirementVersion,
    agent: input.role,
    model: input.model,
    sharedRules,
    roleInstructions,
    systemPrompt,
    inputs,
    constraints: [
      "ตอบกลับเป็น JSON ตาม Handoff Schema ที่แนบมาเท่านั้น",
      "artifact path ต้องเป็น path relative ภายใน run workspace และขึ้นต้นด้วย .agent-office/artifacts/ หรือ docs/ หรือ app/ หรือ src/ หรือ tests/",
      "ห้ามอ้าง test result, token usage หรือ git diff ที่ไม่ได้เกิดขึ้นจริง",
      isImplementer
        ? "ใช้ tools เขียน/แก้ไฟล์จริงภายใต้ run workspace เท่านั้น และระบุ changedFiles ตามจริง"
        : "ห้ามเรียก tool เขียนไฟล์ — ใส่เนื้อหา artifact ใน content เพื่อให้ orchestrator เขียนให้",
      isImplementer
        ? "artifact ที่เป็นผลลัพธ์ (report/manifest) ให้ใส่ content ด้วย"
        : "artifact ที่สร้างเนื้อหาให้ใส่ content ด้วย เพราะ orchestrator เป็นผู้เขียนไฟล์จริง",
      isImplementer
        ? "อ่านไฟล์ได้เฉพาะภายใน run workspace"
        : "ไม่อนุญาตให้ใช้ tool อ่านไฟล์หรือรันคำสั่ง ให้ใช้เฉพาะ Inputs ที่ให้มาเท่านั้น",
    ],
  };
}

export function composePrompt(packet: ContextPacket): string {
  return [
    `# Task ${packet.taskId} — ${packet.agent.toUpperCase()} (${packet.runId})`,
    "",
    "## Shared Rules",
    packet.sharedRules,
    "",
    "## Role Instructions",
    packet.roleInstructions,
    "",
    "## Constraints",
    ...packet.constraints.map((item) => `- ${item}`),
    "",
    "## Inputs",
    JSON.stringify(packet.inputs, null, 2),
    "",
    "## Required Output Metadata",
    JSON.stringify(
      {
        projectId: "agent-office",
        requirementId: packet.requirementId,
        requirementVersion: packet.requirementVersion,
        runId: packet.runId,
        taskId: packet.taskId,
        agent: packet.agent,
      },
      null,
      2,
    ),
    "",
    "ส่ง JSON object เดียวตาม Handoff Schema เท่านั้น ห้ามมีข้อความอื่นนอก JSON",
  ].join("\n");
}
