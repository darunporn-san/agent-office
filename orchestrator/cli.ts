#!/usr/bin/env node
import path from "node:path";
import { BA_MODELS, isBaModel } from "../src/config/agents.ts";
import { runWorkflow, type Logger } from "./workflow-engine.ts";
import { EXECUTABLE_ROLES, parseRoleList } from "./config.ts";
import type { WorkflowOptions } from "./types.ts";

const USAGE = `usage: npm run agent:run -- --run <runId> [options]

options:
  --run <id>                  run id (a-z0-9 และขีดกลาง, 3-41 ตัว) [required]
  --requirement <path>        ไฟล์ requirement (.md) [default: ../shopping-cart-requirement.md]
  --project-dir <path>        โฟลเดอร์โปรเจกต์สำหรับบันทึกผลส่งมอบเมื่อรอบสำเร็จ
  --agents <list>             role ที่จะรัน คั่นด้วย comma [default: ${EXECUTABLE_ROLES.join(",")}]
  --ba-model <model>          โมเดลสำหรับ BA: ${Object.keys(BA_MODELS).join(", ")} [default: chatgpt:gpt-6.2-sol]
  --from <stage>              เริ่มตั้งแต่ stage นี้ (ba,test-plan,ux-ui,sa,backend,frontend,test-cases,review,test,regression)
  --stop-after <stage>        หยุดหลัง stage นี้ ไม่รัน stage ถัดไป เช่น ba หรือ sa
  --previous-requirement <p>  requirements เวอร์ชันก่อน สำหรับ BA delta analysis
  --requirement-version <v>   เวอร์ชัน requirement ปัจจุบัน [default: 1.0.0]
  --force                     รันใหม่แม้ artifact เดิมยังอยู่
  --auto-approve              บันทึก approval แบบ CI (ไม่ใช้ dashboard)
  --help                      แสดงวิธีใช้

หมายเหตุ:
  - ค่าเริ่มต้นเปิด BA/SA และรองรับ Tester เฉพาะ test-plan เมื่อเลือก tester
  - เมื่อเปิด tester จะเตรียม test-plan หลัง BA และรันทดสอบเมื่อ dependency พร้อม
  - เมื่อมีงานต่อจาก BA จะรออนุมัติ Requirement ก่อนเริ่มออกแบบ`;

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const parsed: Record<string, string | boolean> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    if (key === "force" || key === "auto-approve" || key === "help") {
      parsed[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`flag --${key} ต้องมีค่า`);
    }
    parsed[key] = value;
    index += 1;
  }
  return parsed;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const runId = typeof args.run === "string" ? args.run : "";
  if (!runId) {
    console.error(USAGE);
    process.exit(2);
  }

  const requirementPath =
    typeof args.requirement === "string"
      ? args.requirement
      : path.resolve(process.cwd(), "..", "shopping-cart-requirement.md");
  const roles = parseRoleList(
    typeof args.agents === "string" ? args.agents : undefined,
    [...EXECUTABLE_ROLES],
  );

  if (args["ba-provider"] !== undefined) {
    throw new Error("ใช้ --ba-model เพื่อเลือกโมเดลสำหรับ BA");
  }
  const baModel = args["ba-model"];
  if (baModel !== undefined && !isBaModel(baModel)) {
    throw new Error(`--ba-model ต้องเป็น ${Object.keys(BA_MODELS).join(", ")}`);
  }

  const options: WorkflowOptions = {
    runId,
    requirementPath,
    requirementSnapshotPath: typeof args["requirement-snapshot"] === "string" ? args["requirement-snapshot"] : undefined,
    projectDir: typeof args["project-dir"] === "string" ? args["project-dir"] : undefined,
    roles,
    baModel,
    force: args.force === true,
    fromStage: typeof args.from === "string" ? args.from : undefined,
    stopAfter: typeof args["stop-after"] === "string" ? args["stop-after"] : undefined,
    autoApprove: args["auto-approve"] === true,
    previousRequirementsPath:
      typeof args["previous-requirement"] === "string" ? args["previous-requirement"] : undefined,
    requirementVersion:
      typeof args["requirement-version"] === "string" ? args["requirement-version"] : undefined,
  };

  const logger: Logger = {
    info: (message) => console.log(message),
    warn: (message) => console.warn(message),
    error: (message) => console.error(message),
  };

  const abort = new AbortController();
  const onSignal = () => {
    console.log("\nได้รับสัญญาณหยุด — กำลังยกเลิกรอบ...");
    abort.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const result = await runWorkflow(options, logger, abort.signal);
  console.log("\n=== WORKFLOW RESULT ===");
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === "completed" ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
