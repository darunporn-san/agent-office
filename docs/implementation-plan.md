# Implementation Plan — Context Engineering & Structured Handoff

สถานะ: **Implemented; this file records the initial implementation plan**

อ้างอิง workflow ปัจจุบัน: `docs/agent-optimization.md` (หัวข้อ Current Workflow Map and Execution Rules)
ขอบเขตเริ่มต้นในแผนนี้คือ Phase 1–2 และ BA → SA; implementation ภายหลังขยายเป็น full workflow โดยมี BA, SA, Backend และ Tester execute ได้เป็นค่าเริ่มต้น

---

## 1. สรุปผลการตรวจสอบระบบปัจจุบัน

### 1.1 สิ่งที่มีอยู่แล้ว และจะ Reuse

| ส่วนที่มีอยู่ | หน้าที่ปัจจุบัน | แผนการใช้ต่อ |
|---|---|---|
| `src/config/agents.ts` | Fixed model map: BA=haiku, ที่เหลือ=sonnet และ `modelForRole()` | เป็น source of truth สำหรับ model บน UI และ orchestrator โดยตรง ไม่สร้าง model config ซ้ำ |
| `scripts/agent-state.mjs` | เขียน `state.json` แบบ atomic, begin/done/wait-approval/finish/error, heartbeat | Orchestrator เรียกคำสั่งเดิมเพื่ออัปเดต workflow state ไม่เขียน state ซ้อนระบบ |
| `src/app/api/run/route.ts` | list รอบจาก `../agent-runs/<runId>/.agent-office/state.json` | คงเดิม |
| `src/app/api/run/[runId]/route.ts` | อ่าน state และเอกสาร review ตอนรออนุมัติ | คงเดิม และเพิ่มข้อมูล usage/team แบบ backward-compatible เท่าที่จำเป็น |
| `src/app/api/run/[runId]/approval/route.ts` | เขียน `approval.json` ครั้งแรกชนะ | คงเดิม |
| `src/components/AgentOffice.tsx` | Dashboard, polling เฉพาะตอน Follow Run, mock feed เริ่มเมื่อกดเท่านั้น | รักษา layout/design เดิม แก้เฉพาะ data source: enabled agents และ token จริง |
| `src/data/run.ts` | แปลง state เป็น Team Status, workflow, feed | คง logic เดิม เพิ่มการกรอง enabled agent จาก config |
| `src/lib/runner.ts` | path validation, workspace root (`../agent-runs`) | Reuse แนวคิดและเพิ่ม path safety สำหรับ orchestrator |
| `.claude/launch.json` | สั่ง dashboard ผ่าน Claude Code | คงเดิม |

### 1.2 สิ่งที่ยังไม่มี (ต้องสร้างใหม่)

- `.claude/agents/*.md` ทั้ง 8 ตำแหน่ง
- `agent-config/shared-rules.md`, `token-budgets.json`, team/enabled config
- `schemas/agent-handoff.schema.json`
- `orchestrator/context-builder.ts`, `handoff-validator.ts`, `agent-runner.ts`, `token-monitor.ts`
- Workflow engine ขั้นต่ำสำหรับ execute ตามลำดับและ dependency
- วิธีบันทึก execution metadata / token usage จริง

### 1.3 ปัญหาที่พบและต้องแก้

1. **Token Usage เป็นตัวเลขสมมติ** — `AgentOffice.tsx` คำนวณ `128_400 + agents * 1_200` ใน mock mode ขัดกับข้อ 9/6 ที่ห้าม fake token usage ต้องเปลี่ยนเป็นแสดง `—` เมื่อไม่มีข้อมูลจริง และแสดงยอดรวมจาก execution record เมื่อมี
2. **Team Status แสดงทุก agent เสมอ** — ยังไม่มี enabled/disabled config
3. **BA/SA/Agent อื่นไม่มี instructions หรือ permission แยกบทบาท** — ตอนนี้ Claude Code เซสชันเดียวทำทุกอย่าง
4. **Handoff เป็นข้อความ summary** — ยังไม่มี schema validation หรือ artifact reference ที่ตรวจสอบได้
5. **ไม่มี Workspace Isolation** — agent สามารถเห็น dashboard และ run อื่นได้
6. **ไม่มี Git ในทั้งสาม workspace** — "Git Diff Reference" ตามเอกสารทำได้เฉพาะเมื่อ project เป็น Git จริง ต้อง fallback เป็น changed-files manifest และรายงาน Remaining Issue ห้ามสร้าง diff ปลอม

### 1.4 ขอบเขตที่ยังไม่ทำใน Phase 1–2

- Requirement Version Control เต็มรูปแบบ (preserve/compare/impact analysis/re-run เฉพาะ delta) — จะเตรียม data model และ context input `requirementDelta` ไว้ แต่ impact engine เป็น phase ถัดไป
- Backend/Frontend/Reviewer/Tester/DevOps execution จริง — สร้าง definitions, permissions และ context contract ให้ครบก่อน; Phase นี้พิสูจน์ execution ด้วย BA → SA
- Deployment/CI/CD
- เปลี่ยน UI design หรือ workflow visualization

> เหตุที่ต้องมี Workflow slice ใน Phase นี้: Acceptance Criteria กำหนดให้ “ทดลอง BA → SA Workflow ได้จริง” และ “Disabled agent ไม่ถูก execute” จึงต้องมี workflow runner ขั้นต่ำ ไม่ใช่แค่ไฟล์ config

---

## 2. Architecture ที่เสนอ

```text
CLI / npm script
      |
      v
Workflow Engine (TypeScript, no LLM)
  - load team config / enabled agents
  - resolve dependency + required artifacts
  - decide skip / block / execute
  - call agent-state.mjs for state integration
      |
      +----------------> Context Builder
      |                    - role-specific inputs only
      |                    - shared rules + role instructions
      |                    - artifact reuse + requirement delta input
      |                    - write context packet per task
      |
      +----------------> Agent Runner interface
      |                    run(request, signal) -> ExecutionResult
      |                         |
      |                         +-- ClaudeCliRunner (Phase นี้)
      |                         +-- ClaudeSdkRunner (อนาคต: implement interface เดิม)
      |
      +----------------> Handoff Validator
      |                    - validate JSON Schema
      |                    - reject/block before passing downstream
      |
      +----------------> Token Monitor
                           - read CLI usage/modelUsage only
                           - append executions.jsonl
                           - warn against budget; never fabricate/truncate
```

หลักการ:

- Workflow Engine ไม่เรียก LLM เพื่อตัดสินใจว่าจะไปขั้นตอนไหน
- Agent Runner รับ `AgentRunRequest` และคืน `AgentRunResult` เท่านั้น ไม่รู้จัก workflow
- ทุก agent execution เป็น **CLI process ใหม่** มี `sessionId` และ context packet ของตัวเอง
- Orchestrator เป็นผู้เขียน artifacts/state ไม่ให้ BA/SA เขียน repository โดยตรง
- Agent หนึ่งตัวถูกเรียกครั้งเดียวต่อ task; retry เฉพาะ failure/invalid output ตาม limit ไม่ resume conversation และไม่สร้าง nested agent loop
- รองรับ `AbortSignal` สำหรับ cancellation ตลอดเส้นทาง

---

## 3. Agent Execution Design (Claude Code CLI)

### 3.1 ตรวจสอบก่อน implement

จะรัน `claude --version` และ `claude --help` จาก environment จริง แล้วบันทึกเวอร์ชันที่ทดสอบไว้ใน `docs/agent-optimization.md` หรือ README

Flags ที่คาดว่าจะใช้ (ต้องยืนยันจาก help ของเวอร์ชันที่ติดตั้ง):

- `-p` / `--print`
- `--model <alias>` — fixed `haiku`/`sonnet`
- `--output-format json`
- `--json-schema <schema>` — structured output
- `--session-id <uuid>` — session แยกต่อ execution
- `--agents <json-or-file>` — ส่ง agent definition ที่ประกอบจาก shared rules + role instructions
- `--tools <tools...>` — จำกัด built-in tools ตาม role
- `--allowedTools` / `--disallowedTools`
- `--permission-mode dontAsk` สำหรับ BA/SA read-only (สิ่งที่ต้อง prompt จะถูก deny อัตโนมัติ)
- `--add-dir <runDir>` เฉพาะ role ที่ต้องอ่าน workspace
- `--setting-sources` / `--strict-mcp-config` เพื่อลดการรั่วของ config/MCP จากภายนอก

จะไม่ใช้ `--dangerously-skip-permissions` และไม่ตั้งเป็น default

> ต้อง probe รูปแบบ JSON จริงหนึ่งครั้งใน scratch workspace เพื่อยืนยัน field `session_id`, `usage`, `modelUsage`, `duration_ms`, `result`, `structured_output`, `is_error`, `permission_denials` ก่อนเขียน parser ห้ามเดา schema

### 3.2 Workspace Isolation

- `cwd` ของ process = `agent-runs/<runId>` เท่านั้น
- validate `runId` ด้วย `RUN_ID_PATTERN` เดิม และ resolve path แล้วต้องอยู่ใต้ `runsRoot()`
- ไม่ส่ง `--add-dir` ชี้ไป dashboard, `..`, หรือ run อื่น
- Context packet และ artifacts อยู่ใน run เดียวกันใต้ `.agent-office/`
- Orchestrator ไม่ interpolate path ที่ไม่ได้ validate ลง shell command; ใช้ `spawn(file, args)` แบบไม่ผ่าน shell
- Environment ส่งเฉพาะที่จำเป็น ไม่คัดลอก secret ที่ไม่เกี่ยวข้องเข้าสู่ agent context

### 3.3 Tool Permissions ตาม Role (ค่าเริ่มต้น)

| Agent | Tools สำหรับ Phase 1–2 | เหตุผล |
|---|---|---|
| BA | ไม่มี tools (`--tools ""`) | ได้ requirement/delta ที่ orchestrator ป้อนให้เท่านั้น ไม่ scan source code |
| SA | `Read, Grep, Glob` ภายใน run workspace | อ่านเฉพาะ artifacts/architecture ที่เกี่ยวข้อง เขียนไฟล์โดย orchestrator |
| UX/UI | `Read, Grep, Glob` (เตรียมไว้) | อ่าน design system/UI reference ที่เกี่ยวข้อง |
| Backend | `Read, Grep, Glob, Edit, Write, Bash` แบบ whitelist (เตรียม contract ไว้) | ยังไม่ execute ใน Phase นี้ |
| Frontend | เหมือน Backend | รองรับ Frontend Only ใน phase ถัดไป |
| Reviewer | `Read, Grep, Glob, Bash` เฉพาะ test/diff commands (เตรียม contract) | ยังไม่ execute |
| Tester | `Read, Grep, Glob, Bash, Write` เฉพาะ test artifacts (เตรียม contract) | ยังไม่ execute |
| DevOps | `Read, Grep, Glob, Bash` เฉพาะ build/deploy commands ที่อนุมัติ (เตรียม contract) | ยังไม่ execute และ production ต้องมี human approval |

หมายเหตุ: Phase 1–2 จะ implement permission profile ให้ครบทุก role ใน config แต่เปิด execute จริงเฉพาะ BA/SA เพื่อไม่ขยายขอบเขตไปยัง code-writing agents

### 3.4 Timeout / Retry / Cancellation

- timeout ต่อ task อ่านจาก config (default BA 120s, SA 180s; ปรับได้)
- retry สูงสุดตามเอกสาร: BA=1, SA=1, UX/UI=1, Backend=2, Frontend=2, Reviewer=1, Tester=2, DevOps=1
- retry เมื่อ process error, timeout, JSON parse fail หรือ handoff validation fail เท่านั้น
- retry สร้าง session ใหม่และแนบ validation errors เฉพาะส่วนที่จำเป็น ไม่ส่ง full history
- cancellation: kill process tree (รองรับ Windows) แล้วบันทึก execution status `cancelled` และ workflow ไม่ส่งต่อขั้นถัดไป
- token budget เป็น warning target: เก็บ usage จริงและเตือนเมื่อเกิน ไม่ตัด requirement และไม่หยุดงานเพียงเพราะเกิน target

---

## 4. Context Engineering Design

### 4.1 Context Packet ต่อ Task

เขียนไฟล์:

```text
agent-runs/<runId>/.agent-office/
  context/<taskId>.json
  handoffs/<taskId>.json
  executions.jsonl
  usage.json
  artifacts/...
  state.json
  approval.json
```

`context/<taskId>.json` มีเฉพาะ:

- `taskId`, `runId`, `requirementId`, `requirementVersion`
- `agent`, `model`
- `sharedRules` และ `roleInstructions` (หรือ reference ที่ orchestrator โหลดและใส่ใน agent prompt จริง)
- `inputs`: เฉพาะ artifact ที่ role ประกาศว่าจำเป็น พร้อม content/path
- `acceptanceCriteria` ที่เกี่ยวข้อง
- `requirementDelta` ถ้ามี
- `constraints`: ห้าม fabricate, ห้าม scan repo, output schema reference

### 4.2 Role Input Contracts

| Agent | Required inputs | Optional/reused inputs |
|---|---|---|
| BA | current requirement, requirementId/version | business rules, user clarifications, previous requirements.json + delta |
| SA | approved requirements.json | relevant architecture.json, openapi.yaml, database schema, technical decisions |
| UX/UI | relevant user stories + acceptance criteria | design system, UI reference, relevant API fields |
| Backend | assigned task + acceptance criteria + API contract | relevant architecture, schema |
| Frontend | assigned task + acceptance criteria + UI spec + API spec | frontend standards, tracking spec |
| Reviewer | git diff/changed files + acceptance criteria + contracts + developer handoff | review findings ก่อนหน้า |
| Tester | ข้อมูลเฉพาะงานจาก Acceptance Criteria, Contract, UI Spec, Build และหลักฐานที่เกี่ยวข้อง | ใช้ Developer Handoff หรือ Approved Inputs ได้เมื่อไม่มี Reviewer |
| DevOps | approved release + commit/build config + test/review report + approval | deployment config |

Context Builder จะมี allowlist ต่อ role และ **ไม่รับ path อิสระจาก agent** เพื่อไม่ให้ agent ขอไฟล์นอก contract เอง

### 4.3 Requirement Delta / Reuse

- ถ้าระบบส่ง `requirement-delta.json` มาให้ BA จะได้รับ previous requirements + delta แทนการวิเคราะห์ใหม่ทั้งหมด
- SA ได้รับ approved requirements เวอร์ชันใหม่และ previous architecture/implementation-plan เพื่อ reuse ส่วนที่ไม่เปลี่ยน
- Orchestrator เก็บ artifact ตาม `requirementVersion` ไม่ทับเวอร์ชันเดิม
- การคำนวณ delta และ impact analysis อัตโนมัติยังไม่ implement ใน Phase นี้ (Remaining Issue)

### 4.4 Dynamic Team / Disabled Agents

เพิ่ม `agent-config/team.json`:

```json
{
  "agents": {
    "ba": { "enabled": true },
    "sa": { "enabled": true },
    "ux-ui": { "enabled": true },
    "backend": { "enabled": true },
    "frontend": { "enabled": true },
    "reviewer": { "enabled": true },
    "tester": { "enabled": true },
    "devops": { "enabled": true }
  }
}
```

- default ทุกตัว enabled เพื่อรักษา UI และ workflow เดิม
- Workflow Engine ข้าม disabled agent และบันทึก `skipped` พร้อมเหตุผล
- ถ้า disabled agent มี approved external artifact ครบ ให้ใช้ artifact นั้นต่อได้
- ถ้า artifact ไม่เพียงพอ ให้ block และรายงาน `requiredArtifacts`/`blockers` ไม่เปิด agent เอง
- Team Status บน Dashboard แสดงเฉพาะ enabled agents (จำนวน/แถวเปลี่ยนเฉพาะเมื่อ config ปิด agent)
- Dashboard ใช้ Configure Team เลือกบทบาททั้ง 8 และใช้ Workflow ตรวจ Dependency ของงาน

---

## 5. Structured Handoff Design

### 5.1 Common Schema

สร้าง `schemas/agent-handoff.schema.json` ครอบคลุม:

- `projectId`, `requirementId`, `requirementVersion`, `runId`, `taskId`, `agent`
- `status`: `completed | failed | blocked | needs_clarification | changes_required | skipped | cancelled`
- `summary`
- `artifacts[]`: `{ name, path, mediaType, content? }` — path ต้องอยู่ใน run workspace
- `changedFiles[]`: `{ path, changeType }` — ไม่มี Git ก็ยังรายงานไฟล์ที่ orchestrator เขียนได้
- `acceptanceCriteria[]`: `{ id, description, status }`
- `blockers[]`: `{ code, message, requiredInput? }`
- `openQuestions[]`: `{ id, question, blocking }`
- `nextActions[]`: `{ task, agent?, reason }` — เป็นคำแนะนำเท่านั้น workflow engine เป็นผู้ตัดสินใจ

ไม่ให้ agent กรอก token usage หรือ test result เอง; execution metadata และ test evidence เป็น responsabilidad ของ orchestrator/runner

### 5.2 Validation

- ใช้ JSON Schema เป็น source of truth และ `handoff-validator.ts` เป็นตัวตรวจ
- พิจารณาใช้ validator ที่รองรับ keywords ที่จำเป็นเท่านั้น (type, required, properties, items, enum, additionalProperties, pattern) เพื่อไม่เพิ่ม dependency ใหญ่; หากเลือก library จะระบุใน README
- ตรวจเพิ่มเชิงระบบ: `taskId` ตรงกับงาน, `agent` ตรง role, status ที่อนุญาต, artifact path ไม่หลุด workspace, output ไม่อ้าง test ที่ไม่ได้รัน
- Handoff ที่ไม่ผ่านจะถูก retry ตาม limit; ถ้ายังไม่ผ่าน ให้ workflow block และเก็บ raw output เป็น evidence ไม่ส่งต่อ
- เขียน handoff ที่ผ่านแล้วเท่านั้นลง `handoffs/<taskId>.json`

### 5.3 Role Artifacts

- BA: `requirements.json`
- SA: `architecture.json`, `implementation-plan.json`, และ `openapi.yaml` เมื่อจำเป็น
- UX/UI: `design-spec.json`
- Backend: source code + `backend-result.json` + changed-files manifest
- Frontend: source code + `frontend-result.json` + changed-files manifest
- Reviewer: `review-report.json` พร้อม verdict
- Tester: `test-report.json` และ `bug-report.json` เมื่อจำเป็น
- DevOps: `deployment-report.json`

BA/SA structured output จะถูก orchestrator แตกเป็นไฟล์ artifact จริง ไม่ให้ agent เขียนไฟล์เอง

---

## 6. Fixed Model & Config

### 6.1 Source of Truth

Reuse `src/config/agents.ts`:

| Agent | Model |
|---|---|
| BA, UX/UI, Tester, DevOps | GPT-6.2 Sol Light (`low`) |
| SA, Backend, Frontend, Reviewer | GPT-6.2 Sol Medium (`medium`) |

- Orchestrator import map เดียวกับ UI เพื่อป้องกันค่าไม่ตรงกัน
- ไม่มี `--fallback-model`, auto escalation หรือ model selection จาก LLM
- ถ้า CLI ไม่รองรับ model ที่กำหนด ให้ fail ทันที ไม่ silently เปลี่ยน model
- เพิ่ม test เทียบ model ที่ถูกส่งเข้า CLI กับ config

### 6.2 ไฟล์ Config ใหม่

- `agent-config/shared-rules.md` — กฎกลางข้อ 2 ของเอกสาร
- `agent-config/token-budgets.json` — input/output/retry ตามตารางข้อ 6
- `agent-config/team.json` — enabled agents และโหมดทีม
- `agent-config/roles.ts` — role metadata, input contract, permission profile, timeout, artifact names

> เอกสารระบุ `agent-config/models.json` แต่เรามี `src/config/agents.ts` อยู่แล้ว เพื่อไม่สร้าง duplicate system จะไม่สร้าง `models.json`; จะบันทึกเหตุผลนี้ใน README และให้ config loader expose ค่าจาก `src/config/agents.ts`

---

## 7. ไฟล์ที่จะสร้าง/แก้ไข

### 7.1 สร้างใหม่

```text
.claude/agents/ba.md
.claude/agents/sa.md
.claude/agents/ux-ui.md
.claude/agents/backend.md
.claude/agents/frontend.md
.claude/agents/reviewer.md
.claude/agents/tester.md
.claude/agents/devops.md
agent-config/shared-rules.md
agent-config/token-budgets.json
agent-config/team.json
agent-config/roles.ts
agent-config/config-loader.ts
schemas/agent-handoff.schema.json
orchestrator/types.ts
orchestrator/context-builder.ts
orchestrator/handoff-validator.ts
orchestrator/agent-runner.ts
orchestrator/claude-cli-runner.ts
orchestrator/token-monitor.ts
orchestrator/workflow-engine.ts
orchestrator/agent-state-client.ts
orchestrator/cli.ts
orchestrator/paths.ts
orchestrator/tsconfig.json
tests/orchestrator/*.test.ts
tests/fixtures/...
```

### 7.2 แก้ไขแบบจำกัดจุด

| ไฟล์ | การแก้ไข |
|---|---|
| `src/config/agents.ts` | เพิ่ม enabled resolver/role metadata ถ้าจำเป็น โดยคง model map เดิม |
| `src/data/run.ts` | `applyRun`/feed ใช้เฉพาะ enabled agents; รองรับ usage summary field แบบ optional |
| `src/components/AgentOffice.tsx` | โหลด team config จาก API, แสดงเฉพาะ enabled agents; ลบ token ตัวเลขปลอม; แสดง token จริงหรือ `—`; **ไม่แก้ layout/CSS** |
| `src/app/api/run/route.ts` หรือเพิ่ม `src/app/api/team/route.ts` | ส่ง enabled team/model config ให้ UI แบบ read-only |
| `src/app/api/run/[runId]/route.ts` | เพิ่ม `usage` summary ถ้ามี โดย field เดิมต้องยังทำงาน |
| `package.json` | เพิ่ม scripts: `agent:run`, `agent:test`, `orchestrator:build`; ไม่เพิ่ม framework |
| `tsconfig.json` / `.gitignore` | include/exclude build output ให้ Next.js ไม่ชนกับ orchestrator |
| `README.md` | วิธีรัน BA→SA, config, flags ที่รองรับ, ข้อจำกัด Git/token |
| `docs/agent-optimization.md` | เติมผลตรวจสอบ CLI version/flags และจุดที่ตัดสินใจไม่สร้างไฟล์ซ้ำ |

### 7.3 ไม่แตะต้อง

- `src/app/globals.css` และ visual design
- approval semantics ของ `scripts/agent-state.mjs` และ API
- ข้อมูลเดิมใน `agent-runs/shopping-cart` (อ่านอย่างเดียว; test ใช้ run id แยก)
- `next.config.ts`, `src/app/page.tsx`, `src/app/layout.tsx` เว้นแต่ build integration จำเป็น

---

## 8. Initial BA → SA Workflow Slice (Historical)

ส่วนนี้บันทึก workflow slice แรกที่ใช้ยืนยัน Acceptance Criteria ไม่ใช่แผนผัง full workflow ปัจจุบัน ให้ใช้ `docs/agent-optimization.md` หัวข้อ Current Workflow Map and Execution Rules เป็น source of truth

คำสั่งที่ตั้งใจจะให้ใช้ (ชื่ออาจปรับเล็กน้อยตอน implement):

```bash
npm run agent:run -- --run demo-ba-sa --requirement ../shopping-cart-requirement.md --agents ba,sa
```

ลำดับการทำงาน:

1. Load team config + fixed models + token budgets
2. Validate run id, สร้าง run workspace แยกใต้ `agent-runs/demo-ba-sa`
3. ตรวจ enabled agents: ถ้า BA หรือ SA disabled ให้ skip หรือ block ตาม required artifact
4. Reuse `agent-state.mjs init` เพื่อสร้าง state (ถ้ายังไม่มี)
5. `begin 01-ba BA` → Context Builder สร้าง BA packet → ClaudeCliRunner รัน `claude -p` → validate handoff → เขียน `requirements.json` → `done 01-ba BA <summary>`
6. ตรวจ dependency: BA ต้อง completed และมี `requirements.json` ก่อนเริ่ม SA
7. `begin 02-sa SA` → Context Builder โหลดเฉพาะ approved requirements + architecture เดิมถ้ามี → รัน CLI → validate → เขียน `architecture.json`, `implementation-plan.json`, `openapi.yaml` เฉพาะเมื่อจำเป็น → `done 02-sa SA <summary>`
8. บันทึก execution/usage จริง และหยุดหลัง SA (ยังไม่เขียนโค้ด/ไม่อนุมัติแทนมนุษย์)
9. ถ้ามี blocker: `needs_clarification`/`blocked` พร้อมคำถามและ required artifacts; ไม่เรียก agent ถัดไป

การรันซ้ำ:

- ถ้า artifact ของ task ยัง valid และ requirement version เดิม ให้ reuse ไม่เรียก LLM ซ้ำ
- `--force` ต้องระบุชัดเจนจึงจะรันใหม่ (ยังไม่เป็น default)

---

## 9. Token Monitoring

- Parser อ่านจาก CLI JSON result เท่านั้น: `session_id`, `duration_ms`, `usage`, `modelUsage`, `total_cost_usd`, `is_error`, `permission_denials`
- บันทึกต่อ execution ใน `executions.jsonl`: taskId, agent, model, sessionId, exitCode, startedAt, durationMs, tokens (input/output/cache read/cache creation), costUSD (ถ้า CLI ให้), retryAttempt, status
- สรุป `usage.json` ต่อ run: total input/output/cache tokens, total cost, per-agent breakdown, updatedAt
- Dashboard แสดงยอดจริงเมื่อมี และ `—` เมื่อยังไม่มีข้อมูล; ลบตัวเลข mock token เดิม
- เตือน budget warning ใน workflow log และ handoff ไม่แก้/ไม่ fabricate ตัวเลข
- ถ้า CLI ไม่คืน usage ให้บันทึก `null` และแสดง `—` ตามเงื่อนไข "เมื่อ CLI รองรับ"

---

## 10. Testing Plan

### 10.1 Unit/Integration Tests (ไม่ใช้ token จริง)

ใช้ Node test runner + fake CLI fixture ที่คืน JSON ตาม schema เพื่อทดสอบ:

- config loader: model ตรง fixed map, enabled agents ถูกต้อง
- context builder: BA ไม่ได้รับ repo listing/source code; SA ได้เฉพาะ declared artifacts
- path safety: run id/path traversal ถูกปฏิเสธ, workspace อื่นเข้าถึงไม่ได้
- handoff validator: valid ผ่าน, missing field/invalid status/path escape ไม่ผ่าน
- token monitor: parse usage จริงจาก fixture, ไม่มี usage แล้วเป็น null ไม่ใช่ศูนย์ปลอม
- retry limit และ validation retry
- timeout/cancellation ฆ่า process และไม่รันขั้นถัดไป
- disabled agent: ไม่ถูก execute และ external artifact ถูกใช้/หรือ block ถูกต้อง
- dependency: SA เริ่มไม่ได้ถ้า BA ไม่มี artifact
- workflow state ใช้ `agent-state.mjs` เดิมและ Dashboard อ่านได้
- args ที่ส่งให้ CLI ไม่มี `--dangerously-skip-permissions` และ model ถูกต้อง

### 10.2 Real CLI Smoke Test (ใช้ token จริง)

- รัน BA → SA กับ requirement สั้นใน run id ทดสอบแยก
- ยืนยัน session id คนละตัว, model จริง, exit code 0, duration และ token usage ถูกบันทึก
- ยืนยัน artifacts ผ่าน schema และ Dashboard Follow Run แล้วเห็นสถานะ BA/SA
- ทดสอบ disabled SA: ต้องไม่ spawn CLI และรายงาน block/skip
- เก็บผล test และต้นทุนจริงใน `docs/test-results.md` (ถ้ามีค่าใช้จ่ายจะรายงาน)

### 10.3 Regression

- `npx tsc --noEmit` ผ่าน
- `npm run build` ผ่านเมื่อปิด dev server (ตาม README เดิม)
- เปิด dashboard แล้วไม่มี `/api/run` จนกว่าจะกด Follow Run
- mock feed เริ่มเมื่อกด Resume All เท่านั้น
- Approval flow เดิมยังทำงาน

---

## 11. ลำดับการ Implement

### Phase 1 — Foundation

1. Probe CLI version/flags/JSON shape ใน scratch workspace
2. สร้าง shared rules, 8 agent definitions, role metadata, token budgets, team config
3. Config loader + fixed model binding + path safety
4. Tests สำหรับ config/context/permissions เบื้องต้น

### Phase 2 — Context / Handoff / Runner

1. Common handoff schema + validator
2. Context builder และ role input contracts
3. Agent Runner interface + ClaudeCliRunner
4. Token monitor + execution records
5. Timeout/retry/cancellation

### Phase 2.5 — Workflow Slice + Integration (จำเป็นต่อ Acceptance)

1. Workflow engine ขั้นต่ำ: enabled/dependency/skip/block/reuse
2. เชื่อม `agent-state.mjs`
3. BA → SA CLI command
4. Dashboard: enabled agents + real token usage
5. Tests + real smoke test + README/docs

---

## 12. ความเสี่ยงและข้อจำกัด

1. **CLI JSON output อาจต่างตามเวอร์ชัน** — ต้อง probe ก่อนเขียน parser และ pin เวอร์ชันที่ทดสอบในเอกสาร
2. **Permission flags อาจมีผลต่างกันใน Windows** — ทดสอบด้วย process จริงและตรวจ `permission_denials`; ถ้า flags ไม่เพียงพอให้หยุดรายงาน ไม่เปิด bypass
3. **ไม่มี Git ใน project ปัจจุบัน** — Git Diff Reference/Reviewer diff จะเป็น manifest แทน และรายงานข้อจำกัด
4. **ต้นทุน token จริง** — smoke test ใช้ requirement สั้นและรันครั้งเดียว; ผล usage จะรายงานตามจริง
5. **Requirement delta อัตโนมัติยังไม่ครบ** — รองรับ input และ reuse เท่านั้นใน Phase นี้
6. **UI เดิม hardcode จำนวน agent บางส่วน** — การกรอง enabled จะใช้ข้อมูลจาก config เท่านั้น ไม่เปลี่ยน CSS/layout; mock token เดิมจะถูกเอาออกตามข้อห้าม fake usage
7. **Nested agent loop** — ป้องกันด้วยการไม่เปิด Agent/Task tool ให้ agent ใน permission profile และ runner ไม่ spawn agent อื่นโดยอัตโนมัติ

---

## 13. Acceptance Criteria Mapping

| Acceptance Criteria | วิธีพิสูจน์ |
|---|---|
| Agent Definitions ครบ 8 ตำแหน่ง | ไฟล์ `.claude/agents/*.md` + test ตรวจชื่อ/model/instructions |
| Shared Rules ถูกโหลดจริง | Context packet/agent prompt มี shared rules + test assert content; execution log ระบุ rules hash |
| Fixed Model ทำงานจริง | CLI args test + real result modelUsage |
| TypeScript Orchestrator เรียก Claude Code CLI จริง | BA→SA smoke test และ exit/session records |
| Context Builder แยกตาม Role | Unit tests ตรวจ input allowlist |
| Structured Handoff ผ่าน Schema | Validator tests + real handoff files |
| BA → SA รันจริง | `npm run agent:run -- --run <test> --agents ba,sa` |
| ตรวจ Token Usage จริง | `executions.jsonl`, `usage.json`, Dashboard และ test results |
| Disabled Agent ไม่ Execute | Test ตรวจว่าไม่มี CLI invocation และ workflow skip/block |
| Dashboard ทำงานปกติ | tsc/build + regression checklist ข้อ 10.3 |

---

## 14. Current Implementation Snapshot

- Workflow dependencies และ QA execution rules อยู่ใน `docs/agent-optimization.md` หัวข้อ Current Workflow Map and Execution Rules
- รอบจาก Dashboard ใช้ทีมที่เลือกในโปรเจกต์ ส่วน CLI ใช้รายการบทบาทของ CLI
- BA → SA ในหัวข้อ 8 เป็นบันทึก scope เริ่มต้นเท่านั้น ไม่ใช่ข้อจำกัดของ workflow ปัจจุบัน
- การแก้ Workflow เพิ่ม dependency ต้องรักษา migration ของ workflow ที่บันทึกไว้เดิม และเพิ่ม regression test

**ยังไม่ได้แก้ไข source code จนกว่าจะได้รับอนุมัติ**
