# Agent Dependency & Run Readiness — My Agent Office

สถานะ Draft สำหรับอนุมัติ อ้างอิงโค้ดใน workspace ข้อเสนอหลักคือใช้ Task เป็นหน่วยตรวจความพร้อม ใช้ Stage เป็นหน่วยเรียก Agent เดิม และยืนยันผลราย Task จากหลักฐานที่ตรวจได้ วิธีนี้รักษา Workflow และลดการเรียก LLM ซ้ำ

## 1. Current System Analysis

- `agent-config/team.json` เปิดทั้ง 8 roles โดย default ส่วน `src/lib/team.ts` แปลง TeamEnabled และ BA model สำหรับ UI ตรวจค่ารายโปรเจกต์จาก API team และใช้ ROLE_KEYS เป็นรายการที่อนุญาต ตรวจ phase ตามเส้นทาง CLI หรือ project team ตามเดิม
- `orchestrator/context-builder.ts` โหลด `agent-config/shared-rules.md` กับ `.claude/agents/<role>.md` มีไฟล์ตรงกับทั้ง 8 roles ใช้เป็นคำสั่งทำงาน ส่วน dependency ใช้ข้อมูลโครงสร้างจาก TypeScript
- `src/data/workflow.ts` มี 17 Task และรวม 20 QA Task จาก `src/data/qa.ts` ใช้ defaultWorkflow, migrateWorkflow และ validWorkflow คุม ID, layout, configVersion และ edge ที่ต้องตรง template
- `src/lib/start-project-run.ts` อ่านทีมและ workflow ตรวจ active run, requirement.md, baseline และ QA approval version ก่อนส่งรายชื่อ Agent ไป runner มี withRequirementLock สำหรับอ่าน snapshot
- `src/lib/requirement-versions.ts` เก็บ revision ใน SQLite จากเนื้อหา ตรวจ BA baseline และนำผลบางส่วนกลับมาใช้ รวม QA planning ที่ตรง version ส่วน `orchestrator/project-output.ts` ส่งออกเอกสารราย Agent ใช้ Handoff และ run state เป็นหลักฐานต้นทาง
- `src/data/run.ts` ใช้ activeOf และ applyRun สรุปสถานะ Agent จากงานที่ทำอยู่หรือผลล่าสุด `AgentOffice.tsx` อ่าน GET /api/run และ GET /api/run/{runId} ปุ่ม Follow Run เริ่มหรือเกาะรอบเดิมผ่าน POST /api/projects/{id}/runs ส่วน approval ใช้ /api/run/{runId}/approval

## 2. Existing Workflow

`orchestrator/workflow-engine.ts` กำหนด STAGES และ workflowStagesFor เมื่อไม่มี development จะเลือกกลุ่ม planning, BA และ DevOps ตามทีม เมื่อมี workflow รายโปรเจกต์จะใช้ QA Task แยกผ่าน runQa และ qaInputs ส่วนเส้นทางเดิมมี test-plan, test-cases, test, regression และ report ระดับ Stage

| Stage | รอ Stage | เงื่อนไขเดิม |
|---|---|---|
| ba | — | อ่าน Requirement |
| sa, ux-ui, test-plan | ba | planning ขนาน UX และ test-plan เป็น optional |
| devops | sa | optional |
| backend | sa | development |
| frontend | sa, ux-ui | development |
| test-cases | test-plan, sa, ux-ui | development optional |
| review | backend, frontend | optional |
| test | test-cases, backend, frontend, review | optional |
| regression, report | test | optional |

เมื่อเข้าเงื่อนไข approval หลัง BA ต้องรอ Human หรือ CI mode ตามเดิม การ reject หรือ timeout หยุด downstream มี affectedRoles ช่วยเลือกงานตาม impact ในบางเส้นทาง QA planning จำกัด 3 งาน ส่วน execution และ completion ใช้ executionLock งานที่ต้องใช้ build รอ development และ review ที่กำลังทำอยู่

## 3. Gap Analysis

- WorkflowCanvas ใช้ taskWarnings ตรวจปัญหาการเลือกทีมและชื่อ input แต่ชื่อที่พบยังพิสูจน์ความถูกต้องหรือ freshness ไม่ได้ ค่า ready บน canvas จึงอาจหมายถึงเปิดใช้งาน
- start-project-run ตรวจ warnings ก่อนเริ่มทั้งรอบ ขณะที่ dependenciesMet และ qaInputs ตรวจอีกครั้งใน engine กฎทดแทนบางข้อยอมให้ผ่านเมื่อเห็นชื่อครบ แม้ยังขาดหลักฐานเฉพาะ producer
- Stage เดียวครอบคลุมหลาย Task เช่น ba และ review การใช้สถานะ Stage เดียวกับทุก node อาจแสดง Done ทั้งที่ขาดผลบางส่วน ขณะที่ tester ใช้ stage ราย Task ซึ่งต่างจาก STAGES เดิม
- ใน UI ที่ตรวจพบมี Follow Run และปุ่มปรับ workflow ส่วน Run Agent, Run Task, Run All และ Auto Run เป็นช่องทางที่เสนอเพิ่ม คงพฤติกรรม Follow Run สำหรับรอบที่เปิดอยู่
- QaSettings.mode กำหนดค่าเริ่มต้น QA ส่วนการใช้กับ development ทั้งโปรเจกต์ต้องกำหนดนโยบายเพิ่มเพื่อไม่เปลี่ยนงานเดิมเงียบ ๆ

## 4. Proposed Architecture

ใช้ registry ใน shared TypeScript สร้างจาก TASKS และ QA_TASKS เสริมเฉพาะ validation, scope, evidence และ substitute ที่ขาด ใช้ STAGES ระบุข้อจำกัดการเรียกจริง ตรวจ graph ตอนโหลดและตอนบันทึก config เก็บ graph ตาม configVersion ส่วนข้อมูลผลลัพธ์ใช้ snapshot ฝั่ง server

```mermaid
flowchart LR
  T[TASKS + QA_TASKS + STAGES] --> R[Dependency Registry]
  C[Team + Workflow + Scope] --> S[Snapshot]
  A[Requirement + Handoff + Run State] --> S
  R --> E[Readiness Engine]
  S --> E
  E --> U[AgentOffice + WorkflowCanvas]
  E --> G[Run Guard]
  G --> O[Workflow Engine]
  O --> A
```

ใช้ evaluator เดียวใน API และ worker โดย UI อ่านผลจาก API ส่วน scheduler ใช้ evaluator กับ snapshot ใหม่ทุกครั้ง คง taskWarnings สำหรับคำเตือนตอนแก้ config จนย้ายกฎครบ

## 5. Agent & Task Dependency Matrix

คอลัมน์รอและ Output อ้างอิง template จริง ส่วนหลักฐานและ Scope เป็นข้อเสนอ ทุก parent ต้อง COMPLETED พร้อมหลักฐานที่ระบุ หรือมี substitute ที่อนุมัติเฉพาะ edge นั้น งานที่อยู่ใน Stage เดียวกันตรวจตามลำดับภายในผลชุดเดียว ไม่สร้าง dependency รอ process ตัวเอง

F = full-stack, U = frontend-only, A = api-only, Q = qa-only เดิม เครื่องหมาย * หมายถึงตามงานที่เลือกและหลักฐานที่มี ทุกแถวใช้กฎ Blocked, Parallel และ Retry ด้านล่าง

| Agent | Task ID | รอ | Required input / artifact | Output ตาม template | Scope |
|---|---|---|---|---|---|
| ba | analysis | — | requirement.md อ่านได้ มีเนื้อหา | requirements.json | FUA |
| ba | criteria | analysis | ข้อกำหนดที่มี ID | requirements.json | FUA |
| sa | system | criteria | requirements.json พร้อม criteria และ approval ตาม policy | architecture.json, implementation-plan.json | FUA |
| sa | contract | system | architecture และแผนส่วน API | openapi.yaml | FA, U เมื่อเชื่อม API |
| sa | database | system | architecture ส่วนข้อมูล | architecture.json | FA เมื่อมี DB |
| ux-ui | flow | criteria | requirements.json ส่วน UX และ approval ตาม policy | design-spec.json | FU |
| ux-ui | design | flow | user flow ใน design-spec.json | design-spec.json | FU |
| backend | api | contract | openapi.yaml และแผนส่วน backend | — | FA |
| backend | db | database | architecture ส่วน DB และแผนที่เกี่ยวข้อง | — | FA เมื่อมี DB |
| backend | backend-unit | api, db | หลักฐาน implementation ที่เลือก | — | FA |
| frontend | ui | design | design-spec.json ส่วน screens และแผน frontend | — | FU |
| frontend | integration | ui, contract | UI ที่สร้างแล้วและ openapi.yaml | — | FU เมื่อเชื่อม API |
| frontend | frontend-unit | ui, integration | หลักฐาน UI และ integration ที่เลือก | — | FU |
| reviewer | review | backend-unit, frontend-unit | ผล unit และรายการเปลี่ยนแปลงของ build | review-report.json | FUA |
| reviewer | security | backend-unit, frontend-unit | ผล unit และขอบเขต security ของ build | review-report.json | FUA |
| devops | environment | system | architecture ส่วน deployment | environment.json | FUA* |
| devops | ci | environment | environment.json | ci-config.json | FUA* |

เครื่องหมาย — ใน Output หมายถึง template ไม่มีชื่อไฟล์ ใช้ Handoff และหลักฐานตรวจสอบงานใน build เดียวกัน เช่น ผล test command หรือรายการไฟล์ที่ยืนยันได้ ตรวจ backend-result.json และ frontend-result.json เมื่อมีตาม qaInputs โดยไม่สมมติว่ามีทุกครั้ง ส่วน optional context เช่น OpenAPI สำหรับ UI ที่ไม่เชื่อม API และข้อมูล deployment สำหรับงานที่ไม่ใช้ ให้ส่งเฉพาะเมื่อเกี่ยวข้อง

### QA Matrix

ทุกแถวเป็น Agent tester ใช้ requiredArtifacts ตรงจาก qa.ts และตรวจด้วย qaInputs สัญลักษณ์ + ใน Scope หมายถึงเปิดเพิ่มเองเมื่อเข้าเงื่อนไข ค่า Q ใช้ default เดียวกับ F และต้องมี input จากระบบเดิมหรือ approved artifacts

| Task ID | รอ | Required artifacts | Output | Scope |
|---|---|---|---|---|
| requirement-review | criteria | requirements.json | requirement-review.json | FUAQ |
| test-plan | criteria | approved-requirements | test-plan.json | FUAQ |
| functional-test-cases | criteria | acceptance-criteria | functional-test-cases.json | FUAQ |
| api-test-cases | contract | openapi.yaml, acceptance-criteria | api-test-cases.json | FAQ |
| ui-test-cases | design | design-spec.json | ui-test-cases.json | FUQ |
| integration-test-cases | contract | integration-contract | integration-test-cases.json | FAQ |
| e2e-test-cases | flow, design | user-flow, interface-specs | e2e-test-cases.json | FUQ |
| automation-test-prep | functional-test-cases | test-framework, test-cases | automation-test-prep.json | FQ |
| functional-test | functional-test-cases | functional-test-cases.json, testable-build | functional-test-report.json | FUQ |
| api-test | api-test-cases, api | api-test-cases.json, api-ready | api-test-report.json | FAQ |
| ui-test | ui-test-cases, ui | ui-test-cases.json, ui-ready | ui-test-report.json | FUQ |
| integration-test | integration-test-cases | integration-test-cases.json, integrated-components | integration-test-report.json | FAQ |
| e2e-test | e2e-test-cases | e2e-test-cases.json, integrated-build | e2e-test-report.json | FUQ |
| accessibility-test | ui | ui-ready, accessibility-scope | accessibility-test-report.json | FUQ |
| visual-regression-test | ui | ui-ready, visual-baseline | visual-regression-test-report.json | FUQ |
| performance-test | criteria | approved-nfr, test-environment | performance-test-report.json | + |
| analytics-test | — | tracking-spec, target-build | analytics-test-report.json | + |
| retest | api-test, ui-test | bug-fix, bug-id, original-case | retest-report.json | + |
| regression | — | regression-scope, target-build | regression-report.json | FUAQ |
| test-report | 11 งานด้านล่าง | execution-results | test-report.json | FUAQ |

test-report รอ api-test, ui-test, integration-test, accessibility-test, visual-regression-test, performance-test, analytics-test, regression, retest, e2e-test และ functional-test ที่อยู่ในแผน ต้องมีผลอย่างน้อยหนึ่งรายการและระบุ coverage เมื่อขาดงานที่เลือกให้แสดง partial preview แยกจากรายงานสมบูรณ์ ผลทดสอบที่พบ bug ใช้เป็น evidence ได้เมื่อ execution จบและ payload ถูกต้อง แยก verdict จากสถานะ process

**กฎร่วมทุกแถว**

- Blocked เมื่อขาด input, parent, approval หรือหลักฐานไม่ตรง version ระบุชื่อที่ขาดและ producer ราย edge หาก producer ปิดให้ใช้เฉพาะ artifact ที่ผ่าน validation หรือทางเลือกตาม scope
- Parallel เมื่อไม่มีเส้นทาง dependency ระหว่างงาน ผ่านข้อจำกัด Stage และไม่มี write conflict เช่น system กับ flow หลัง BA และ approval ใช้ planning group เดิม review กับ security ใช้รายงานเดียวกันจึงรวม invocation
- Retry เฉพาะ FAILED ที่แก้สาเหตุแล้วและ input ยังตรง snapshot ส่วน Re-run ใช้กับ STALE หรือผู้ใช้สั่งทำใหม่โดยยืนยันผลกระทบ ตรวจ guard ใหม่เสมอ
- Optional dependency ใช้ตาม Stage optional และขอบเขตที่อนุมัติ เช่น review เป็น optional ใน engine แต่ถ้า QA ต้องใช้ testable-build ต้องมีหลักฐานจาก review, dev result หรือ target ที่กำหนดครบตาม qaInputs

## 6. Dependency Graph

กราฟย่อของ template ก่อนปรับ scope ตารางด้านบนระบุ edge QA ครบ ใช้ registry สร้างกราฟจริงด้วย ID เดิม

```mermaid
flowchart LR
  analysis --> criteria
  criteria --> system & flow
  system --> contract & database & environment
  environment --> ci
  contract --> api & integration
  database --> db
  api & db --> BU[backend-unit]
  flow --> design --> ui
  ui --> integration & FU[frontend-unit]
  integration --> FU
  BU & FU --> review & security
  criteria --> Q[QA planning]
  contract & design --> Q
  Q --> X[QA execution]
  api & ui --> X
  X --> R[test-report]
```

Compile ตรวจ unknown ID, duplicate, self-edge และ cycle ด้วย topological sort พร้อมคืนเส้นทางที่วน ตรวจทั้ง edge ที่เพิ่มจาก input และ Stage barrier หลังรวมงานใน Stage เดียว ตัดเฉพาะ internal edge ที่ตรวจได้ตามลำดับ หากเกิดวงจรให้หยุดก่อน enqueue

## 7. State Transition Diagram

เดิม AgentStatus มี idle, working, completed, error ส่วน StageRecord มี completed, failed, skipped, blocked และ run มี awaiting_approval แยก readiness, execution และ freshness เพื่อรักษาประวัติ

```mermaid
stateDiagram-v2
  [*] --> DISABLED: Agent หรือ Task ปิด
  [*] --> BLOCKED: ยังขาดเงื่อนไข
  DISABLED --> BLOCKED: เปิดแล้วประเมินใหม่
  BLOCKED --> READY: ครบทุกเงื่อนไข
  READY --> BLOCKED: input เปลี่ยนหรือ resource ถูกจอง
  READY --> DISABLED: ปิดงาน
  BLOCKED --> DISABLED: ปิดงาน
```

```mermaid
stateDiagram-v2
  [*] --> QUEUED: guard จองสำเร็จ
  QUEUED --> RUNNING: ตรวจซ้ำและเริ่ม worker
  QUEUED --> SKIPPED: ยกเลิกหรือ snapshot เปลี่ยนก่อนเริ่ม
  RUNNING --> COMPLETED: ตรวจผลและบันทึกสำเร็จ
  RUNNING --> FAILED: error timeout หรือหลักฐานไม่ครบ
  COMPLETED --> STALE: input ที่ใช้เปลี่ยน
  STALE --> QUEUED: สร้าง attempt ใหม่
  FAILED --> QUEUED: retry ผ่าน guard
  COMPLETED --> QUEUED: ยืนยัน re-run
```

STALE เป็น freshness ของผลเดิม ไม่แก้ execution history การกลับ QUEUED สร้าง attempt ใหม่ SKIPPED มีเหตุผลและไม่เท่ากับ COMPLETED เมื่อรอ approval ให้คง awaiting_approval ที่ระดับ run และ BLOCKED ที่ downstream

## 8. Readiness Engine Design

1. อ่าน snapshot ล่าสุดของ project, team, workflow, scope, requirement, approval, build, active attempt และ artifact index ตรวจ revision และ config validity
2. ประเมิน enabled และ applicable ก่อน ใช้ qaInScope ร่วมกับ defaultQaTasks สำหรับค่าเริ่มต้นเท่านั้น เก็บการเลือกของผู้ใช้ใน disabled
3. ตรวจ requirement ด้วยตัวอ่านเดิมและเนื้อหาจริง ตรวจ JSON, YAML, QA schema, Handoff และ field ที่จำเป็น เช่น apiReady ต้องเป็น true ใช้ qaInputs สำหรับ derived keys เช่น user-flow และ acceptance-criteria
4. ตรวจ producer, status, version, hash และ input lineage รวม approval ของ revision ปัจจุบัน ตรวจ external input เช่น integration-contract, visual-baseline และ bug-id จาก approved settings ที่มีหลักฐาน ห้ามเดาจากชื่อไฟล์
5. ตรวจ active execution, Stage barrier และ resource lock ส่งเหตุผลทั้งหมดที่แก้ได้พร้อม action และ upstream status ใช้ canRun เมื่อ READY และมี execution target ที่รองรับเท่านั้น

### Scope และ Custom Team

ใช้ scope รายโปรเจกต์แบบ opt-in สำหรับ development ส่วนโปรเจกต์เก่าคงการตีความ qa.mode เฉพาะ QA จนผู้ใช้ยืนยัน Full Stack ใช้ทั้งสองสาย Frontend Only ใช้ design และ UI หากต้องเชื่อม API ให้ใช้ contract ที่ตรวจแล้วหรือเปิด SA API Only ใช้ backend และ contract ส่วน UX เป็นทางเลือกตามงาน Q ใช้ target เดิมตาม qaInScope

เมื่อยืนยันว่าไม่มี DB หรือ integration ให้ตัดเฉพาะ edge ของงานนั้นจาก unit test พร้อมบันทึกเหตุผล Review ใช้ unit ของสายที่อยู่ใน scope Retest ใช้ผลที่ตรงกับ bug และ original-case ตามสายที่เกี่ยวข้อง การปิด Agent อย่างเดียวไม่ตัด edge หากขาด producer ให้แสดง MISSING_PRODUCER และทางเลือกเปิดทีม หรือนำเข้าหลักฐานที่รองรับ ตรวจ INVALID_TEAM สำหรับ role แปลก ค่า enabled ผิดชนิด หรือไม่มีงานที่รันได้

## 9. Run Guard & Orchestration

- Manual Run และ Run Task ระบุ ID เดียว หากต้องเรียก Stage ร่วมให้แสดงรายการงานที่จะทำก่อนยืนยัน หากแยกไม่ได้ให้คืน SHARED_STAGE_REQUIRED ห้ามสั่งทั้ง Agent โดยเงียบ
- Run Agent เลือกเฉพาะงานของ role ที่พร้อมและยังต้องทำ แสดงงานที่รอ role อื่น ประเมินใหม่หลังแต่ละผล Run All ใช้ทั้งแผนที่เลือก Auto Run ใช้แผนเดียวกันเมื่อเปิดโดยผู้ใช้และหยุดที่ approval หรือเมื่อไม่มีความคืบหน้า
- ก่อน enqueue ใช้ SQLite transaction ตรวจ revision และจอง attempt ด้วย unique active key ต่อ project และ execution unit รวม idempotency key ต่อ request คงการป้องกัน active run เดิมและตรวจ CLI ที่ใช้ workspace เดียวกัน
- Worker ตรวจ guard อีกครั้งก่อนเรียก runner รวม CLI, retry และ resume ตรวจสิทธิ์ถือ lease และ input hashes ก่อน publish ด้วย หาก snapshot เปลี่ยนให้เก็บผลเป็นประวัติแต่ห้ามส่งต่อเป็น fresh
- Scheduler เลือก READY ตามลำดับ template ที่เสถียร รวมงาน Stage เดียวที่ผ่านเงื่อนไขภายนอกทั้งหมด ตรวจ internal edge หลังได้ผล หากหลักฐานบางส่วนขาดให้ block เฉพาะสายที่เกี่ยวข้อง
- ใช้ Promise.all เฉพาะกลุ่มที่ปลอดภัย คง QA planning limit 3 และ executionLock ตรวจ path ของ source, artifact และ build ที่เขียนร่วมกัน ถ้าไม่ทราบขอบเขตให้เรียงลำดับ
- หลัง commit ผล ประเมินลูกและงานที่รอ resource ใหม่ รวมงานที่ใช้ derived inputs เมื่อไม่มี READY และไม่มีงาน active ให้สรุป blocked พร้อมเหตุผล หรือจบรอบเมื่อครบแผน ไม่วน retry อัตโนมัติ

## 10. Data Model & TypeScript Interfaces

ใช้ Task, RoleKey, WorkflowConfig, QaSettings, StageRecord และ Handoff เดิม เพิ่ม metadata แบบ additive

```ts
type Readiness = "DISABLED" | "BLOCKED" | "READY"
type Execution = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "SKIPPED"
type Scope = QaMode
interface DependencyRule {
  task: Task
  scopes: Scope[]
  inputs: string[]
  evidence: string[]
  optional: string[]
  substitutes: Record<string, string[]>
}
interface ArtifactRef {
  projectId: string
  producer: Task["id"]
  runId: string
  attemptId: string
  name: string
  path: string
  revision: number
  schemaVersion: number
  requirementVersion: number
  buildId?: string
  hash: string
  consumed: Record<string, string>
}
interface TaskAttempt {
  projectId: string
  taskId: string
  unitId: string
  attemptId: string
  runId: string
  snapshotId: string
  execution: Execution
  freshness?: "FRESH" | "STALE"
  reason?: string
}
interface ReadinessResult {
  taskId: string
  canRun: boolean
  status: Readiness
  execution?: Execution
  freshness?: "FRESH" | "STALE"
  blockingReasons: { code: string; message: string; upstreamId?: string }[]
  missingInputs: string[]
  missingArtifacts: string[]
  waitingForTasks: string[]
  suggestedActions: string[]
}
```

เก็บ attempt และ artifact metadata ใน SQLite อ้างไฟล์เดิมที่ผูกกับ run โดยใช้ immutable copy เมื่อ path ถูก overwrite ใช้ producer และ revision แยกผลชื่อเดียวกัน ถ้าเป็น external input เก็บ source และ approval แยกจาก producer จริง

## 11. API Contract

GET /api/projects/{id}/readiness คืน snapshotId, configVersion, requirementVersion, tasks และสรุปตาม Agent พร้อมรายการ execution units ใช้ no-store และตรวจ project ownership ตาม route เดิม

```json
{
  "taskId": "system",
  "canRun": false,
  "status": "BLOCKED",
  "blockingReasons": [{"code":"WAITING_TASK","message":"รอ BA สรุป Acceptance Criteria","upstreamId":"criteria"}],
  "missingInputs": [],
  "missingArtifacts": ["requirements.json"],
  "waitingForTasks": ["criteria"],
  "suggestedActions": ["เปิดงาน Acceptance Criteria ของ BA"]
}
```

ขยาย POST /api/projects/{id}/runs ด้วย mode = task | agent | all | auto | retry | rerun, targetId, snapshotId, requestId และ confirmedTaskIds ตามกรณี คง payload เดิมสำหรับ Follow Run ตรวจ target ด้วย registry ฝั่ง server คืน 202 พร้อม runId และ acceptedTaskIds หรือคืนรอบเดิมเมื่อ request ซ้ำ คืน 409 พร้อม readiness ล่าสุดเมื่อ conflict, 400 เมื่อ payload ผิด และ 404 เมื่อไม่พบโปรเจกต์ ใช้ approval route เดิมแล้ว refresh snapshot

## 12. UI/UX Changes

- WorkflowCanvas ใช้ node, edge, legend และ detail panel เดิม แยก toggle เปิดงานจากปุ่ม Run ให้แก้ config ได้แม้ dependency ขาด แสดง Blocked พร้อมชื่อ parent และสถานะ ใช้ข้อความและ icon ร่วมกับสีเดิม
- AgentOffice แสดงจำนวน Ready ต่อ role ปุ่ม Run Agent เปิดเมื่อมีงานที่เริ่มได้ แสดงรายการที่รอและปุ่มไปยัง upstream หาก BA ขาด Requirement ให้ลิงก์ Add Requirement หาก SA รอ criteria ให้เปิด BA หาก frontend รอ design ให้เปิด UI Design
- Run Task แสดง input ที่ขาดและผลที่ stale พร้อมปุ่ม Retry หรือ Re-run ตามสถานะ ใช้ข้อความที่อ่านด้วย keyboard และ screen reader ได้ข้างปุ่ม disabled
- Run All แสดงจำนวนที่จะเริ่มทันที รอ upstream และติดปัญหา เปิดเมื่อมีงานพร้อมอย่างน้อยหนึ่งงาน หากมี run เดิมให้ใช้ Follow Run และ Stop Following ตามเดิม
- Refresh หลังบันทึก requirement, team, workflow, approval และเมื่อ run state เปลี่ยน ใช้ polling เดิมระหว่างรันและตรวจ revision เมื่อกลับเข้า tab ป้องกัน response เก่าทับใหม่ ระหว่างโหลดหรือ workflowDirty ให้ระงับคำสั่งเริ่มงาน

## 13. Artifact Invalidation Strategy

1. บันทึก requirement revision ด้วย service เดิม เปรียบเทียบ hash ของเนื้อหาเต็ม ตรวจการแก้จากภายนอกด้วย metadata แล้วอ่านไฟล์เมื่อเปลี่ยน ตรวจซ้ำก่อน dispatch
2. เมื่อผลผ่าน validation บันทึก hash, schemaVersion, producer, build และ consumed hashes ของ input ที่ส่งจริง รวม config เฉพาะส่วนที่มีผล ใช้ revision แยกจาก QA artifactVersion ซึ่งเป็น format version
3. เมื่อ overwrite ให้ BA วิเคราะห์ revision ใหม่ ระหว่างรอตั้ง downstream เป็น BLOCKED เก็บผลเก่าทุกเวอร์ชัน เมื่อได้ requirements.json ให้เปรียบเทียบส่วนตาม ID, scope และ requirementSlice ที่แต่ละงานใช้
4. หากเปลี่ยนเฉพาะข้อความ UI และ contract กับแผน backend ส่วนที่ใช้เท่าเดิม ให้ทำเฉพาะงานที่ consume ส่วน UI และลูกที่ผลเปลี่ยน ตรวจ approval ใหม่ตาม policy หากแยกส่วนไม่ได้ให้ใช้ hash ทั้ง input
5. ส่งต่อ invalidation เมื่อ output ที่ลูกใช้เปลี่ยนจริง หาก output ใหม่เท่ากันและ context อื่นตรง ให้ reuse พร้อมบันทึก lineage ใหม่ ห้ามนำผล QA ข้าม target build หรือ environment โดยไม่มีหลักฐาน
6. อ่าน baseline เดิมแบบ lazy เฉพาะโปรเจกต์ที่เปิด หากพิสูจน์ producer หรือ version ไม่ได้ให้แสดงขอตรวจรับหรือ rerun เก็บไฟล์และประวัติเดิมทั้งหมด

ใช้ metadata index และ reverse edges ตรวจเฉพาะงานที่เปลี่ยน ไม่เรียก LLM เพื่อหา dependency, status หรือ freshness ใช้ context-builder ส่งเฉพาะ required inputs และส่วนที่เกี่ยวข้องตาม role หลีกเลี่ยงการอ่าน source ทั้งโปรเจกต์ทุกครั้ง

## 14. Edge Cases

- Requirement ว่าง อ่านไม่ได้ หรือถูกลบระหว่าง run ให้ block งานที่เกี่ยวข้องและเก็บ snapshot เดิมเพื่อ audit
- ไฟล์ชื่อเดียวกันจากต่าง run หรือ producer ให้เลือกตาม lineage หากกำกวมให้ block ตรวจ path ภายในพื้นที่ที่อนุญาต
- Agent ปิดระหว่างทำงาน ให้หยุด enqueue ใหม่ ตรวจ config ก่อน publish และให้ผู้ใช้ยืนยันผลที่ยังใช้ได้
- Worker หยุดหลังเขียนไฟล์แต่ก่อน commit ให้ตรวจ lease และ process ก่อนปล่อยจอง คืนผลจาก manifest เมื่อยืนยันได้เท่านั้น
- Approval ของ revision เก่าหรือ rejected ให้รอการตัดสินใหม่ ไม่อนุมัติแทนผู้ใช้
- QA target ที่มีเพียง URL ยังขาด build และ environment สำหรับการสร้าง testable-build ตรวจตาม qaInputs

## 15. Test Scenarios

| กรณี | ผลที่คาด |
|---|---|
| BA enabled ไม่มีไฟล์ หรือมีแต่ whitespace | BLOCKED พร้อม Add Requirement |
| Requirement พร้อมและไม่มี active run | analysis READY ส่วน criteria ตรวจใน Stage เดียว |
| BA สำเร็จแต่ criteria ขาดหรือ approval ค้าง | system และ flow รอพร้อมเหตุผล |
| SA และ UX พร้อมพร้อมกัน | เริ่ม planning ขนานได้ |
| ปิด BA และมี approved artifact ตรง revision | เปิดเฉพาะ edge ที่หลักฐานครบ |
| ปิด BA และมีไฟล์เก่าชื่อถูกต้อง | STALE และ MISSING_PRODUCER |
| U ไม่มี integration หรือ A ไม่มี DB ที่ยืนยันแล้ว | unit รอเฉพาะงานใน scope |
| Custom Team มี role ไม่รู้จักหรือ graph วน | ปฏิเสธก่อน dispatch |
| QA มี api-ready แต่ไม่มี case | api-test รอ case |
| QA planning 4 งานและ execution 2 งาน | planning สูงสุด 3 ส่วน execution ทีละงาน |
| test-report มีผลบางส่วน | ระบุงานที่ขาดและไม่สรุปครบ |
| สอง tab กดพร้อมกันหรือ CLI ชน web | มี worker เดียวต่อ unit |
| เปลี่ยน requirement หลัง enqueue | guard ยกเลิก attempt เก่าก่อนเริ่ม |
| เปลี่ยนเฉพาะ UI และ backend input เท่าเดิม | reuse backend พร้อม lineage |
| Retry หลัง failure และเปลี่ยน build | ประเมิน input ใหม่ก่อนเริ่ม |
| Legacy workflow และ Follow Run | migrate ได้และติดตามรอบเดิม |
| ตรวจ readiness ซ้ำโดยไม่มีการเปลี่ยน | ไม่มี LLM call หรือ full source scan |

## 16. Files to Create / Modify

| เสนอ | ไฟล์ | งาน |
|---|---|---|
| Create | src/data/dependency-registry.ts, src/data/readiness.ts | compile rules และ pure evaluator |
| Create | src/lib/readiness-snapshot.ts, src/lib/run-guard.ts | อ่านหลักฐานและจอง execution |
| Create | src/app/api/projects/[id]/readiness/route.ts | ส่ง snapshot |
| Modify | src/data/workflow.ts, src/data/qa.ts, src/data/run.ts | ใช้ type และตัวเลือกเดิมร่วมกับผลใหม่ |
| Modify | src/lib/db.ts, src/lib/requirement-versions.ts, src/lib/start-project-run.ts | metadata, version และ admission |
| Modify | src/app/api/projects/[id]/runs/route.ts | เพิ่ม mode และ idempotency |
| Modify | orchestrator/workflow-engine.ts, orchestrator/qa-tasks.ts, orchestrator/context-builder.ts | dispatch, evidence และ context |
| Modify | src/components/AgentOffice.tsx, WorkflowCanvas.tsx, TeamConfigModal.tsx, workflow.css | readiness และ controls |
| Create / Modify | tests/orchestrator/readiness.test.ts, workflow-engine.test.ts, qa-tasks.test.ts | ทดสอบ matrix, guard และ compatibility |

## 17. Implementation Plan

1. หลังอนุมัติ ตรวจตัวอย่าง Handoff จริง กำหนด evidence ราย Task และทดสอบ registry ครบ 37 ID เปิด evaluator แบบอ่านอย่างเดียวเทียบผลเดิม
2. เพิ่ม snapshot API และ UI เหตุผลพร้อม refresh ตรวจผล BA, SA และ QA กับโปรเจกต์เก่า
3. เพิ่ม transaction guard และ worker recheck สำหรับเส้นทางเดิม ทดสอบ concurrent request และ recovery ก่อนเปิด Run Task และ Run Agent
4. เพิ่ม lineage, selective rerun และ scope opt-in ทดสอบ overwrite และ reuse ด้วย fixture เดิม
5. เปิด Run All และ Auto Run หลังตรวจ approval, parallel limit และการหยุดเมื่อไม่มีงานพร้อม วัดจำนวน invocation และ token ที่ลดลงจาก reuse

## 18. Risks & Open Questions

- หลักฐานย่อยของ criteria, database, unit และ security อาจยังไม่พอ ต้องตรวจ Handoff จริงก่อนอนุมัติการรันราย Task หากยังแยกไม่ได้ให้ใช้ Stage ร่วมพร้อมยืนยัน
- ควรให้ scope ใหม่เป็นตัวเลือกแยกจาก qa.mode หรือใช้ค่าเดียวหลัง migration? ข้อเสนอเริ่มแบบ opt-in เพื่อรักษาพฤติกรรมเดิม
- ใครมีสิทธิ์รับรอง external artifact และกำหนดอายุของ build? เสนอใช้ช่องทาง approval เดิมและผูกกับ project, revision และ target
- ควรอนุญาต partial test-report เป็นผลสมบูรณ์หรือไม่? เสนอให้เป็น preview จนได้ผลครบตามแผน
- หาก CLI เขียน workspace เดียวกันโดยไม่มี SQLite guard อาจเกิด race ต้องยืนยันว่าจะใช้ shared lock ที่ workspace หรือกำหนดให้ CLI ผ่าน service เดียวกัน
- Auto Run ควรเริ่มเมื่อผู้ใช้เปิดต่อรอบหรือเปิดถาวรรายโปรเจกต์? เสนอเปิดต่อรอบเพื่อควบคุมค่าใช้จ่ายและรักษา approval เดิม

รออนุมัติ Design ก่อนเริ่ม Implementation
