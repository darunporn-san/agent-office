# My Agent Office Dashboard

หน้า Dashboard เริ่มและติดตามรอบงานของทีม Agent ผ่าน Claude Code และรองรับโมเดล GPT สำหรับขั้น BA ผ่านบัญชี ChatGPT หรือ OpenAI API
เมื่อเปิดหน้า Project ระบบจะแสดงไฟล์ requirement และการตั้งค่าทีมที่บันทึกไว้
กด **Follow Run** เพื่อเริ่มรอบจาก `requirement.md` ตามทีมที่ตั้งไว้ หรือติดตามรอบที่กำลังทำงานอยู่
**Stop Following** หยุดแสดงความคืบหน้า และรอบงานยังทำต่อในพื้นหลัง
ถ้าเริ่มรอบด้วย CLI ให้ส่งพาธของไฟล์ในโปรเจกต์ผ่าน `--requirement` เพื่อให้ Dashboard เชื่อมโยงรอบได้

ระบบ Agent ใช้ **TypeScript Orchestrator** ควบคุม workflow และเรียกโมเดลตามการตั้งค่าของ Agent

### ใช้โมเดล GPT กับ BA

ในหน้าโปรเจกต์ เปิด **Configure Team → BA model** เลือกโมเดล แล้วกด **Save team** ก่อนกด **Follow Run** เพื่อเริ่มรอบใหม่ การตั้งค่านี้บันทึกแยกตามโปรเจกต์

- **GPT-6.2 Sol (ChatGPT)** ใช้โควตาของบัญชี ChatGPT ผ่าน `codex exec` ให้ติดตั้ง Codex CLI และลงชื่อเข้าใช้ด้วย ChatGPT ผ่าน `codex login` ในเครื่องที่รัน Dashboard ถ้า CLI อยู่นอก `PATH` ให้ตั้ง `AGENT_CODEX_PATH` ใน `.env.local` เป็นพาธของตัวรัน
- **GPT-6.2 Sol (API)** และ **GPT-6.2 Astra (API)** ใช้โควตาของโปรเจกต์ OpenAI API ตั้ง `OPENAI_API_KEY` ใน `.env.local` หรือ environment ของโปรเซสที่รัน Orchestrator

รอบที่สำเร็จจาก Dashboard จะอัปเดตเอกสารใน `docs/<agent>/` ของโฟลเดอร์ที่แสดงใน **Project Overview → Location** เช่น `docs/ba/requirements.md` และ `docs/sa/architecture.json` ไฟล์โค้ดใช้พาธของไฟล์ในโปรเจกต์ ดูผลย้อนหลังผ่าน **Artifacts** และ **Run History** หากเริ่มรอบด้วย CLI ให้ใช้ `--project-dir` ร่วมกับ `--requirement` ที่อยู่ในโฟลเดอร์นั้นเพื่อบันทึกผลส่งมอบ

## Run

```powershell
npm install
npm run dev
```

เปิด http://localhost:3000

## Orchestrator

เอกสารออกแบบ: [docs/agent-optimization.md](docs/agent-optimization.md)
แผน implement: [docs/implementation-plan.md](docs/implementation-plan.md)
ผลทดสอบ: [docs/test-results.md](docs/test-results.md)

### คำสั่งหลัก

```powershell
# ทดสอบ (ไม่ใช้ token จริง)
npm run agent:test
npm run orchestrator:build

# รัน BA -> SA จริง (ใช้ token จริง)
npm run agent:run -- --run demo-ba-sa --requirement ../shopping-cart-requirement.md --agents ba,sa --stop-after sa

# หยุดรออนุมัติ architecture จาก Dashboard หลัง SA (default)
npm run agent:run -- --run demo-ba-sa --requirement ../shopping-cart-requirement.md --agents ba,sa

# รันซ้ำ input เดิม: reuse artifact ไม่เรียก LLM ซ้ำ
npm run agent:run -- --run demo-ba-sa --requirement ../shopping-cart-requirement.md --agents ba,sa --stop-after sa

# บังคับรันใหม่
npm run agent:run -- --run demo-ba-sa --requirement ../shopping-cart-requirement.md --agents ba,sa --stop-after sa --force

# Requirement delta
npm run agent:run -- --run demo-ba-sa-v2 --requirement ../requirement-v2.md --previous-requirement ../agent-runs/demo-ba-sa/.agent-office/artifacts/requirements.json --requirement-version 2.0.0 --agents ba,sa --stop-after sa
```

ตัวเลือกสำคัญ:

- `--stop-after <stage>`: หยุดหลัง stage ที่กำหนด (เช่น `sa`) ไม่รัน stage ถัดไป และไม่อนุมัติแทนมนุษย์
- `--auto-approve`: โหมด CI ที่บันทึก approval โดยไม่ใช้ dashboard
- `--force`: รันใหม่แม้ input/artifact เดิมยังอยู่
- `--previous-requirement <path>`: requirements เวอร์ชันก่อนสำหรับ BA delta
- `--requirement-version <version>`: เวอร์ชันปัจจุบัน (default `1.0.0`)

### ขอบเขต Phase 1–2

Execute จริงเฉพาะ **BA/SA** โดยค่าเริ่มต้น (เปลี่ยนได้ด้วย `AGENT_EXECUTABLE_ROLES=ba,sa,backend` เมื่อได้รับอนุมัติ)
role อื่นมี definitions, permissions และ context contracts พร้อม แต่ยังไม่ execute

### Agent Configuration

```text
.claude/agents/*.md          role instructions (8 ตำแหน่ง)
agent-config/shared-rules.md กฎกลางที่โหลดเข้าทุก execution
agent-config/team.json       enabled agents + external artifacts
agent-config/token-budgets.json  input/output warning target + retry + timeout
src/config/agents.ts         fixed model map (source of truth)
schemas/agent-handoff.schema.json  common handoff schema
orchestrator/                workflow engine, context builder, runner, validator, token monitor
```

ค่าเริ่มต้น BA=haiku และ SA/UX-UI/Backend/Frontend/Reviewer/Tester/DevOps=sonnet
ไม่มี auto model escalation และไม่มี `--fallback-model`

### Execution Safety

- `cwd` ของ Claude Code CLI = `../agent-runs/<runId>`
- ไม่ใช้ `--dangerously-skip-permissions` และไม่ตั้งเป็น default
- BA/SA ไม่ได้รับ file tools เพื่อไม่ให้ scan repository
- ปิด nested agent ผ่าน `--disallowedTools Agent,Task,WebFetch,WebSearch`
- ใช้ `--safe-mode` ลด hooks/plugins/CLAUDE.md และโหลด shared rules + role instructions ผ่าน `--append-system-prompt`
- timeout, retry limit และ cancellation ทำงานใน runner
- ทุก handoff ผ่าน JSON schema + business validation ก่อนส่งต่อ

## วิธีที่ Claude Code ใช้ร่วมกับหน้านี้

แต่ละรอบเก็บไว้ที่ `../agent-runs/<runId>/` (เปลี่ยนด้วยตัวแปร `AGENT_RUNS_DIR`)
Dashboard ตามรอบที่ state.json อัปเดตล่าสุดให้อัตโนมัติ

```text
agent-runs/<runId>/
  .agent-office/
    state.json              สถานะที่ Dashboard อ่าน
    approval.json           คำตัดสินที่ Dashboard เขียน (ครั้งเดียว ครั้งแรกชนะ)
    usage.json              token/cost จริงจาก CLI
    executions.jsonl        session, exit code, duration, usage ต่อ execution
    context/<taskId>.json   context packet ที่ส่งให้ agent
    handoffs/<taskId>.json  structured handoff ที่ผ่าน validation
    artifacts/              requirements/architecture/implementation-plan/openapi
    workflow-result.json    สรุปผล workflow
  docs/
    architecture.md         Dashboard แสดงให้ตรวจก่อนอนุมัติ
    openapi.yaml
```

Claude Code อัปเดตสถานะด้วย `scripts/agent-state.mjs` เดิม:

```powershell
node scripts/agent-state.mjs init <runDir> [requirementPath]
node scripts/agent-state.mjs begin <runDir> <stage> <role>
node scripts/agent-state.mjs done  <runDir> <stage> <role> <summary> [--failed]
node scripts/agent-state.mjs wait-approval <runDir> [timeoutMinutes]   # หยุดรอ + heartbeat ทุก 2 วินาที
node scripts/agent-state.mjs finish <runDir> <pass|fail> <summary>
```

ชื่อ stage ใช้ขึ้นต้นด้วยเลข: 01-ba, 02-sa, 02-approval, 03-backend, 04-frontend, 05-review, 06-test, 07-fix-N, 08-retest-N
`begin` ซ้อนกันได้ (Backend + Frontend ทำพร้อมกัน)

### Human approval

- หลัง SA ให้รัน `wait-approval` ซึ่งหยุดจน Dashboard ส่ง approve/reject (พิมพ์ `DECISION=approve|reject|timeout`)
- Reject หรือหมดเวลา: รอบถูกปิดเป็น finished (ไม่ผ่าน) ให้หยุดก่อนเขียนโค้ด
- ถ้า heartbeat เงียบเกิน 20 วินาที Dashboard ขึ้น Stopped และปิดปุ่ม
- API ที่เปลี่ยนสถานะรับเฉพาะ `Content-Type: application/json`

## ข้อจำกัด

- สถานะระดับขั้นตอน ไม่ใช่การแก้ไฟล์สดของ agent และจริงเฉพาะตอนที่เซสชัน Claude Code เปิดอยู่
- Token แสดงจาก CLI เมื่อมีข้อมูลจริง; ไม่มีข้อมูลแสดง `—`
- UX/UI และ DevOps ยังไม่มีใน workflow ที่ execute จริง จึงเป็น Idle
- ยังไม่มี Git ใน workspace จึงใช้ changed-files manifest แทน Git diff
- Requirement version control เต็มรูปแบบยังเป็นงาน phase ถัดไป (ตอนนี้รองรับ delta input + reuse)
- อย่ารัน `npm run build` ขณะที่ `npm run dev` เปิดอยู่ (โฟลเดอร์ `.next` จะชนกัน)
