import { readFile } from "node:fs/promises";
import path from "node:path";
import { agentDefinitionPath, artifactsDir, sharedRulesPath } from "./paths.ts";
import type { Handoff, RoleKey } from "./types.ts";
import { assignedTasks, parseObject, requirementSlice, technicalDesign } from "./role-context.ts";
import { qaById } from "../src/data/qa.ts";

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
  previousArtifacts?: Record<string, string | undefined>;
  findings?: Handoff;
  qaInputs?: Record<string, string>;
  taskScope?: { enabled: string[]; disabled: string[] };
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
  for (const handoff of Object.values(handoffs).reverse()) {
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
  const qaTask = input.role === "tester" ? qaById.get(input.taskId) : undefined;
  const planningTests = input.taskId === "test-plan-tester";
  const preparingCases = input.taskId === "test-cases-tester";
  const reporting = input.taskId === "report-tester";
  const isImplementer = !qaTask && !planningTests && !preparingCases && !reporting && ["backend", "frontend", "tester"].includes(input.role);
  if (qaTask) {
    Object.assign(inputs, input.qaInputs);
  } else if (input.role === "ba") {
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
      input.previousArtifacts?.["requirements.json"] ??
      (await readArtifact(input.runDir, "requirements.json"));
    const artifact = (name: string) => artifactContent(input.handoffs, name) ?? input.previousArtifacts?.[name] ?? readArtifact(input.runDir, name);
    const developer = input.role === "frontend" || input.role === "backend";
    const tasks = developer ? assignedTasks(parseObject(await artifact("implementation-plan.json")), input.role) : [];
    if (reporting) {
      inputs.testReport = await artifact("test-report.json");
      const regression = await artifact("regression-report.json");
      if (regression) inputs.regressionReport = regression;
    } else if (input.role === "devops") {
      inputs.architecture = await artifact("architecture.json");
    } else if (input.role === "sa") {
      if (requirementArtifact) inputs.requirements = requirementArtifact;
    } else if (requirementArtifact) {
      const scope = requirementSlice(requirementArtifact, input.role, tasks, !!input.previousArtifacts);
      if (scope && Object.keys(scope).length) inputs.requirements = scope;
    }
    if (developer) {
      inputs.implementationPlan = { tasks };
      const architecture = parseObject(await artifact("architecture.json"));
      if (architecture) inputs.architecture = technicalDesign(architecture, input.role, tasks);
    }
    if (developer || input.role === "reviewer" || (input.role === "tester" && !planningTests && !reporting)) {
      const openapi = await artifact("openapi.yaml");
      if (openapi && (!developer || tasks.some((task) => task.api !== false))) inputs.openapi = openapi;
    }
    if (input.role === "frontend" || (input.role === "tester" && !planningTests && !reporting)) {
      const design = await artifact("design-spec.json");
      if (design) inputs.designSpec = design;
    }
    if (input.role === "tester" && !planningTests && !reporting) {
      const plan = await artifact("test-plan.json");
      if (plan) inputs.testPlan = plan;
      if (!preparingCases) {
        const cases = await artifact("test-cases.json");
        if (cases) inputs.testCases = cases;
        if (input.taskId.startsWith("regression-")) {
          inputs.previousTestReport = await artifact("test-report.json");
        }
      }
    }
    if (input.findings) {
      inputs.findings = {
        summary: input.findings.summary,
        actions: input.findings.nextActions.filter((item) => item.agent?.toLowerCase() === input.role),
        report: input.findings.artifacts.find((item) => item.name === "bug-report.json" || item.name === "review-report.json")?.content,
      };
    }
    if (input.role === "tester" && !inputs.requirements && !reporting) {
      const criteria = Object.values(input.handoffs).find((handoff) => handoff.agent === "ba")?.acceptanceCriteria;
      if (criteria?.length) inputs.acceptanceCriteria = criteria;
    }
    for (const [taskId, handoff] of Object.entries(input.handoffs)) {
      if (handoff.agent === "ba") {
        if (input.role !== "sa") continue;
      } else if (input.role === "reviewer" || (input.role === "tester" && isImplementer)) {
        if (!["backend", "frontend", "reviewer"].includes(handoff.agent)) continue;
        if (handoff.agent === "reviewer" && input.role === "tester") {
          inputs.integrationReview = handoff.artifacts.find((item) => item.name === "review-report.json")?.content;
        }
      } else continue;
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
      ...(qaTask ? [
        "ทำเฉพาะ " + qaTask.id + " และส่ง JSON ตามชื่อ " + qaTask.outputArtifacts[0] + " ที่กำหนดในคำสั่งรอบนี้",
        qaTask.taskCategory === "planning" ? "วางแผนเท่านั้น ห้ามรันการทดสอบหรืออ้างผลการทดสอบ"
          : qaTask.id === "test-report" ? "สรุปเฉพาะผลจริงใน Inputs ห้ามรันการทดสอบใหม่"
          : "ตรวจเฉพาะขอบเขตที่ระบุ ส่ง verdict และ evidenceReferences พร้อมข้อมูลการทดสอบจริง",
      ] : []),
      ...(input.taskScope?.disabled.length ? [
        "ขอบเขตงานรอบนี้ " + input.taskScope.enabled.join(", "),
        "ห้ามทำงานที่ปิดไว้ " + input.taskScope.disabled.join(", ") + " ใช้ผลเดิมที่ส่งมาให้เมื่อเกี่ยวข้อง",
      ] : []),
      ...(reporting ? ["สรุปผลการทดสอบที่ได้รับเป็น qa-summary.json เท่านั้น ห้ามรันซ้ำหรือสร้างผลใหม่"] : []),
      ...(input.role === "devops" ? [
        "จัดทำเฉพาะข้อกำหนด Environment และ CI/CD ตามงานที่เปิดไว้ ส่ง environment.json และ ci-config.json ตามลำดับ ห้าม deploy หรือรันคำสั่ง",
      ] : []),
      ...(input.role === "ba" ? [
        'ใน requirements.json เก็บเอกสาร Markdown ใน "requirements.md" และกำหนด "scope" เป็นแผนที่จาก ID ไปยังรายชื่อ role ที่ต้องใช้ เช่น {"FR-01":["ux-ui","frontend","tester"]} ให้เก็บ scope และ impact แยกจาก Markdown',
        'เมื่อมี Requirement Delta ให้เพิ่ม "impact":{"complete":true,"ids":["FR-01"],"roles":["ux-ui","frontend","tester"]} โดยใช้ ID และบทบาทจริงที่ได้รับผลกระทบทั้งทางตรงและทางอ้อม หากไม่แน่ใจให้ใช้ complete=false',
      ] : []),
      ...(planningTests ? [
        "เขียน Test Case จาก Acceptance Criteria เท่านั้น ห้ามเปิดเว็บ รันคำสั่ง ทดสอบจริง หรือสรุปผลการทดสอบ",
        "ส่ง .agent-office/artifacts/test-plan.json พร้อม content เป็น JSON ที่มี cases โดยแต่ละรายการระบุ id, acceptanceCriteriaIds, preconditions, testData, steps และ expectedResult ระบุกรณีที่รอคำตอบแยกไว้",
      ] : []),
      ...(preparingCases ? [
        "เตรียม API/UI Test Cases ตามขอบเขต พร้อมข้อมูลทดสอบและสคริปต์ใน .agent-office/artifacts/test-cases.json เท่านั้น ห้ามรันการทดสอบ",
      ] : []),
      ...(input.role === "reviewer" ? [
        "ตรวจ Integration และยืนยันว่า Build พร้อมทดสอบ ส่ง review-report.json โดยระบุ testableBuild=true เมื่อมีหลักฐานว่าพร้อมเท่านั้น",
      ] : []),
      ...(input.role === "backend" || input.role === "frontend" ? [
        "ส่งผลใน " + input.role + "-result.json พร้อม targetBuild, testableBuild และ " +
          (input.role === "backend" ? "apiReady" : "uiReady") +
          " ระบุ integratedComponents และ integratedBuild ตามหลักฐานจริงเฉพาะเมื่อพร้อมให้ Tester ใช้งาน",
      ] : []),
      ...(input.role === "tester" && isImplementer ? [
        input.taskId.startsWith("regression-")
          ? "รัน Regression Test และส่ง regression-report.json พร้อมผลจริงและหลักฐานเพื่อ QA Sign-off"
          : "รัน Functional / API / UI / E2E ตามขอบเขตและส่ง test-report.json พร้อมผลจริงและหลักฐาน",
        "ใช้ verdict=PASS และ status=completed เฉพาะเมื่อผ่านทุกกรณีที่จำเป็น หากพบบั๊กให้ส่ง bug-report.json และ status=changes_required",
      ] : []),
      ...(["tester", "reviewer"].includes(input.role) ? [
        "เมื่อพบข้อผิดพลาดให้ระบุ nextActions[].agent เป็น frontend หรือ backend ตามผู้รับผิดชอบ พร้อมรายละเอียดและหลักฐานเฉพาะงานที่ต้องแก้",
      ] : []),
      ...(input.findings ? ["แก้เฉพาะบั๊กที่มอบหมายและรัน Unit Test ที่เกี่ยวข้อง"] : []),
      ...(input.role === "sa" ? [
        "ใช้ inputs.requirements เป็นผล BA ที่ส่งต่อ หากเป็น JSON ที่มีฟิลด์ requirements.md หรือ markdown ให้อ่านเนื้อหาในฟิลด์นั้น",
        "เชื่อมโยงงานกับ FR และ AC ระบุคำถามที่ยังเปิดอยู่และงานที่ติดเงื่อนไขแยกจากงานที่เริ่มได้ ห้ามตัดสินใจแทนผู้ใช้",
        "ส่ง architecture.json และ implementation-plan.json พร้อม content ใน .agent-office/artifacts/ และส่ง openapi.yaml เฉพาะเมื่อมี API",
        "ระบุ tasks เป็น array พร้อม owner (frontend หรือ backend), moduleIds, FR/AC IDs และ api=false เมื่องานไม่ใช้ API ระบุ id และ owner ของ modules และ shared=true สำหรับส่วนที่ใช้ร่วมกัน",
      ] : []),
      "ตอบกลับเป็น JSON ตาม Handoff Schema ที่แนบมาเท่านั้น",
      "artifact path ต้องเป็น path relative ภายใน run workspace และขึ้นต้นด้วย .agent-office/artifacts/ หรือ docs/ หรือ app/ หรือ src/ หรือ tests/",
      "ห้ามอ้าง test result, token usage หรือ git diff ที่ไม่ได้เกิดขึ้นจริง",
      qaTask ? "ห้ามแก้ Application Code และห้ามเขียนไฟล์โดยตรง ให้ส่ง artifact ผ่าน content" : isImplementer
        ? "ใช้ tools เขียน/แก้ไฟล์จริงภายใต้ run workspace เท่านั้น และระบุ changedFiles ตามจริง"
        : "ห้ามเรียก tool เขียนไฟล์ — ใส่เนื้อหา artifact ใน content เพื่อให้ orchestrator เขียนให้",
      isImplementer
        ? "artifact ที่เป็นผลลัพธ์ (report/manifest) ให้ใส่ content ด้วย"
        : "artifact ที่สร้างเนื้อหาให้ใส่ content ด้วย เพราะ orchestrator เป็นผู้เขียนไฟล์จริง",
      qaTask && qaTask.taskCategory !== "planning" && qaTask.id !== "test-report"
        ? "ใช้เฉพาะเป้าหมายและข้อมูลทดสอบที่ระบุ ห้ามเปลี่ยนข้อมูลร่วม" : isImplementer
        ? "อ่านไฟล์ได้เฉพาะภายใน run workspace"
        : "ไม่อนุญาตให้ใช้ tool อ่านไฟล์หรือรันคำสั่ง ให้ใช้เฉพาะ Inputs ที่ให้มาเท่านั้น",
    ],
  };
}

export function composePrompt(packet: ContextPacket, includeRules = true): string {
  return [
    `# Task ${packet.taskId} — ${packet.agent.toUpperCase()} (${packet.runId})`,
    "",
    ...(includeRules ? ["## Shared Rules", packet.sharedRules, "", "## Role Instructions", packet.roleInstructions, ""] : []),
    "## Constraints",
    ...packet.constraints.map((item) => `- ${item}`),
    "",
    "## Inputs",
    JSON.stringify(packet.inputs),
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
    ),
    "",
    "ส่ง JSON object เดียวตาม Handoff Schema เท่านั้น ห้ามมีข้อความอื่นนอก JSON",
  ].join("\n");
}
