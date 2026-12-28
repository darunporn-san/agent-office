# Phase 2.4 — Critical Policy Remediation & Targeted Re-Audit

## A. Executive Summary

| รายการ | ผล |
|---|---|
| Implementation Status | **PARTIAL–COMPLETE**: H1, H2, H4 RESOLVED (FIXTURE_VERIFIED); H3 PARTIALLY_RESOLVED (อาการหลักที่ audit ระบุถูกแก้ ส่วน evidence ของ backend-unit / frontend-unit รอ business rule) |
| Previous Phase 3 Decision | NO-GO |
| Current Phase 3 Decision | **CONDITIONAL GO** (เงื่อนไขใน J) |
| Actual Architecture | Hybrid DAG (ไม่เปลี่ยน) |
| Production Verification | PRODUCTION_NOT_VERIFIED ทุกข้อ ใช้ fixture, temp DB, mock child process และ mock runner เท่านั้น |

Baseline ที่ตรวจจริงก่อนแก้: `npm run agent:test` = 72 pass / 0 fail / 0 skip, `tsc --noEmit` exit 0 ตรงกับรายงาน 2.3

## B. HIGH Blocker Resolution Matrix

ทุกข้อ **Reproduce ได้ก่อนแก้** ด้วย [phase24-remediation.test.ts](../tests/orchestrator/phase24-remediation.test.ts) (ผลก่อนแก้: 7 จาก 10 subtests ล้ม, ตรงกับอาการใน 2.3) Agent Invocation Count ของ Invalid Input ทุกกรณี = 0

### H1 · F1 — Invalid Web Approval Accepted → RESOLVED (FIXTURE_VERIFIED)
- **Root cause:** [findBaBaseline](../src/lib/requirement-versions.ts#L49) อ่าน `JSON.parse(raw)?.decision` ไฟล์ `{}`, `null`, `[]` หรือไม่มี decision ได้ `undefined` ซึ่งถูกตีความเหมือนไม่มีไฟล์ จึงผ่านเงื่อนไข `decision === undefined`
- **Before:** `{}` → readiness false, POST 202, SA completed
- **After:** POST 409, SA ไม่ถูกเรียก
- **Fix:** เพิ่ม `approvalDecisionOf` ใน [execution-policy.ts](../src/data/execution-policy.ts) เป็นตัวแปล decision เดียว ใช้ใน findBaBaseline และ [readiness-snapshot.ts](../src/lib/readiness-snapshot.ts) ไฟล์ที่มีอยู่ต้องมี `approve | reject | pending` ที่ชัดเจน ไม่เช่นนั้นเป็น `invalid` ไม่แตะ hash contract
- **Tests:** `{}`, invalid JSON, `null`, `[]`, ไม่มี decision, decision ชนิดผิด, pending, reject, wrong hash, wrong revision → BLOCKED ทั้ง baseline/readiness/Web/worker; approve ปกติ, BA enabled → ผ่านตามเดิม
- **Limitation:** ไม่มีไฟล์ approval + stage `01-approval` completed ยังถือว่า approved (พฤติกรรมเดิมของ CI auto-approve ตามที่ 2.3 ให้คงไว้) ไม่มีไฟล์และไม่มี stage → BLOCKED

### H2 · F3 — Cross-build QA Test Cases Accepted → RESOLVED สำหรับกรณีที่ audit ระบุ (FIXTURE_VERIFIED)
- **Root cause:** findBaBaseline เก็บเฉพาะ `payload.data` ของ planning artifact ทิ้ง targetBuild/identity และ admission ไม่ตรวจ input ของงาน QA เลย (taskWarnings ข้าม QA node เมื่อส่ง stages เข้าไป) readiness ตรวจแล้ว false แต่ [startProjectRun](../src/lib/start-project-run.ts) รับ 202
- **Fix:**
  1. `findBaBaseline(..., targetBuild)` ใช้ `validQaArtifact` ตัวเดียวกับ worker กรอง planning artifact เมื่อมี target build ที่ตั้งไว้ (ผู้เรียก: readiness, startProjectRun, workflow GET)
  2. startProjectRun ใน QA-only launch: ถ้าทุก QA task ใน scope ติด `taskWarnings` ให้ปฏิเสธ 409
- **Tests:** b1 + target b1 → 202; b1 + target b2 → 409; build identity เป็น null + target b2 → 409; ไม่มี QA/Agent launch เมื่อ blocked
- **Limitations (ไม่ได้ครอบคลุม / ไม่ได้สร้างกฎใหม่):**
  - ไม่ตั้ง target build → ยัง reuse ได้ตาม semantics เดิมของ `validQaArtifact`
  - **Open Decision:** Existing policy ปฏิบัติต่อ planning artifact เป็น build-bound (validQaArtifact ตรวจ targetBuild) ผมยึดตามนั้น ไม่ได้แยก "build-independent test design" เพราะ policy ยังไม่ระบุ ต้องการ approval ถ้าจะให้ reuse ข้าม build ได้
  - M2 (legacy flag ได้ VERIFIED โดยไม่มี build id) ไม่ได้แก้
  - ไม่มี worker-side re-validation ของ prior (เป็นงาน Phase 3 Worker-side recheck) worker ใช้ snapshot ที่ admission กรองแล้ว
  - Regression ตามรายการที่ไม่ได้เขียนเป็น test แยก: Multiple Builds ± Target, Partial QA, Regression ต่าง build (ครอบคลุมโดย tests เดิมใน qa-tasks.test.ts: "QA reports ... never combine distinct builds or environments")

### H3 · F2/F4 — SA Dispatch with UNVERIFIED Acceptance Criteria → PARTIALLY_RESOLVED (FIXTURE_VERIFIED)
- **Root cause:** [dependenciesMet](../orchestrator/workflow-engine.ts#L315) ใช้เพียง stage status ของ BA (`stageBarrier`) ไม่ตรวจว่า output ของ BA มี Acceptance Criteria
- **Fix:** ในโหมด project workflow ถ้า dependency คือ BA ที่ถูก request ต้องมี `requirements.json` ใน handoff ผ่าน `validApprovedRequirements` (ฟังก์ชันเดิมที่ approval policy ใช้) ไม่เช่นนั้น SA ถูก BLOCKED พร้อมเหตุผล "Acceptance Criteria ยังไม่ได้รับการยืนยัน (UNVERIFIED)" ไม่เพิ่ม BA invocation ไม่เปลี่ยน shared stage
- **Tests:** valid AC → ba-ba, sa-sa; ไม่มี AC และ `{}` → เรียกแค่ ba-ba (SA = 0)
- **Not resolved / Open Business Rule:** audit ระบุว่า Review completed ได้แม้ `backend-unit`/`frontend-unit` ไม่มี evidence ผมไม่บังคับ เพราะ Dependency Registry ต้องการ flag `backendUnit`/`frontendUnit` แต่ prompt ของ agent จริง ([backend.md](../.claude/agents/backend.md)) ไม่ได้สั่งให้ส่ง flag นี้ การบังคับจะทำให้ Reviewer ถูกบล็อกใน production ทุกรอบ ต้องให้ผู้ใช้ตัดสินว่าจะแก้ prompt หรือผ่อน registry
- **Scope:** ตรวจเฉพาะ workflow run (CLI แบบไม่มี snapshot ไม่เปลี่ยน)
- **Fixture changes (ต้องรายงาน):** แก้ test เดิม 2 ข้อใน [workflow-engine.test.ts](../tests/orchestrator/workflow-engine.test.ts) ให้ mock BA ส่ง requirements ที่มี AC ("project reuse ...", และ "workflow toggles ...") ข้อหลังแยกเป็น 2 run: run เดิมยืนยันว่า SA ถูก block เมื่อไม่มี AC ส่วน assertion เดิมของ SA (completed, context packet) ย้ายไปรันกับ BA ที่มี AC ไม่มี assertion ถูกลบหรือผ่อน

### H4 · F7 — Invalid Team / Workflow Configuration → RESOLVED (FIXTURE_VERIFIED)
- **Root cause (2 จุด):**
  1. startProjectRun ใช้ `getTeamConfig` ที่ normalize ค่า (`"false"` ไม่ใช่ boolean → default เปิด agent) readiness ตรวจ raw team จึงไม่ตรงกัน
  2. [migrateWorkflow](../src/data/workflow.ts#L145) ตรวจ legacy ด้วยการมี key `functional-test` ซึ่งเป็น id ปัจจุบันด้วย config ใดที่มี key นี้จึงถูก "migrate" แบบเงียบ ทิ้ง dependency key ที่ไม่รู้จักและแทนที่ edges (silent coercion) และ `validWorkflow` ไม่ตรวจ extra dependency key
- **Fix:** `validSavedTeam` / `hasValidTeamConfig` ตรวจ raw JSON (readiness และ admission ใช้ตัวเดียวกัน) startProjectRun ปฏิเสธ 409 `INVALID_TEAM` / `INVALID_WORKFLOW` ก่อน launch; `validWorkflow` ตรวจ dependency key ต้องเป็น task id ที่รู้จัก; `migrateWorkflow` ปฏิเสธ key/disabled id ที่ไม่ใช่ id ปัจจุบันหรือ legacy; `getWorkflow` ไม่ throw TypeError เมื่อ team เป็น `null` (readiness จึงรายงาน `INVALID_TEAM`)
- **Tests:** team `"false"`, role ไม่รู้จัก, array, null → readiness `INVALID_TEAM` + POST 409 + ไม่มี launch; workflow PUT ที่มี dependency key ไม่รู้จัก → 400; stored workflow ที่มี key ไม่รู้จักหรือ disabled id ไม่รู้จัก → ไม่ launch; valid config ยัง 202; legacy migration test เดิมผ่าน
- **Limitations / Migration Requirement:**
  - config ที่เก็บไว้และมี key ครบทุก task แต่ edges ต่างจาก template (รวมถึง edge วนรอบ) ยังถูก migrate โดยรีเซ็ต edges เป็นค่า template เพราะ test เดิม ("registry has 20 unique tasks...") กำหนดพฤติกรรมนี้ไว้ ถือเป็น Open Decision
  - `disabled` ที่มี id ซ้ำ ไม่ถือว่า invalid (เป็น set membership; test เดิมสร้างลักษณะนี้) ผมเคยเพิ่มกฎนี้แล้วถอนออก
  - ข้อมูลเก่าที่ตอนนี้ถูกปฏิเสธต้อง migrate เอง ไม่มีการแก้ config อัตโนมัติ
  - CLI ไม่มีการอ่าน team config ของ project จึงไม่เกี่ยว ส่วน workflow snapshot ที่ worker รับผ่าน `validWorkflow` ตัวเดียวกัน

## C. Policy Parity Matrix (fixture เดียวกัน)

| Case | Readiness | Web Admission | Worker (mock) | Expected | Actual |
|---|---|---|---|---|---|
| Approval `{}` / null / [] / no decision / invalid JSON / pending / reject | blocked | 409 | ไม่ถูกเรียก (SA=0) | BLOCKED | ตรงกัน |
| Approval wrong hash / revision | blocked | 409 | — | BLOCKED | ตรงกัน |
| Approval approve (BA off, valid baseline) | ready | 202 | SA 1 ครั้ง | ALLOWED | ตรงกัน |
| Approval file ไม่มี + stage approval completed | ready | 202 | — | ALLOWED (behavior เดิม) | ตรงกัน |
| QA cases b1, target b1 | — | 202 | — | ALLOWED | ตรงกัน |
| QA cases b1 / null identity, target b2 | blocked | 409 | ไม่ launch | BLOCKED | ตรงกัน |
| BA ไม่มี AC | — | 202 (BA ทำงาน) | SA=0 | BLOCKED SA | ตรงกัน |
| BA มี AC | — | 202 | SA 1 ครั้ง | ALLOWED | ตรงกัน |
| Team ผิดชนิด | INVALID_TEAM | 409 | ไม่ launch | BLOCKED | ตรงกัน |
| Workflow key/disabled ไม่รู้จัก | 409 INVALID_WORKFLOW | 409 | ไม่ launch | BLOCKED | ตรงกัน |

CLI: ไม่มีการเปลี่ยน flag/command; CLI รับ policy ใหม่ผ่าน `runWorkflow` (H3) และ `validWorkflow` (H4) เท่านั้น ไม่ได้รันแยกบน CLI process จริง

## D. Test Results

| รายการ | ผล |
|---|---|
| Baseline | 72 pass / 0 fail / 0 skip (ตรวจก่อนแก้) |
| New regression | 11 (1 suite + 10 subtests) pass |
| รวมหลังแก้ | **83 total, 83 passed, 0 failed, 0 skipped** |
| Type check (`tsc --noEmit`) | exit 0 |
| Production build (`npm run build`) | สำเร็จ |
| Lint | **NOT_VERIFIED** ไม่มี lint script |
| Browser regression | **NOT_RUN** ไม่มีการเปลี่ยน UI |

## E. Architecture Verification

Task 37 nodes / 53 edges, Execution Unit 27 nodes / 39 edges (graph.mjs ของ 2.3 รันซ้ำ, assertion ผ่าน), Circular 0, Registry issues 0 Dependency Registry, shared stage, stage barrier และ parallel execution ไม่ถูกแก้ ทดสอบเดิมของ parallel / QA planning limit ผ่าน

## F. Remaining Findings

| ID | สถานะ | Phase 3 Blocker |
|---|---|---|
| H3 (ส่วน backend-unit / frontend-unit → Review) | PARTIALLY_RESOLVED, รอ business rule | **เงื่อนไข**: ไม่กระทบ admission safety โดยตรง แต่ต้องตัดสินก่อน Worker-side recheck |
| M1 หลักฐานไฟล์หาย | NOT_RESOLVED (ไม่แตะ) | No (2.3 ไม่พบ bypass approval ด้วยตัวเอง) |
| M2 legacy flag → VERIFIED โดยไม่มี build id | NOT_RESOLVED, รอ policy | No ถ้าตั้ง target build; Open Decision |
| M3 poll refresh | NOT_RESOLVED | No (แค่ latency) |
| L1 Diagnostic ซ้อน | NOT_RESOLVED | No |

CRITICAL 0, HIGH 0 ที่ reproduce ได้, MEDIUM 3, LOW 1 + Open Decisions 3 (ดู I)

## G. UI and Compatibility

- UI/CSS เปลี่ยน: 0 ไฟล์ ไม่มีการแตะ component, style หรือ layout; API response ใหม่ใช้ code เดิม (`INVALID_TEAM`, `INVALID_WORKFLOW`) ที่ UI map ไว้แล้ว
- **Behavioral Changes:** (1) approval ที่ไม่มี decision ถูก BLOCKED; (2) planning artifact ต่าง build ไม่ถูก reuse เมื่อตั้ง target; (3) POST runs คืน 409 สำหรับ team/workflow ที่เก็บไว้ผิด และ QA-only ที่ทุก task ขาด input; (4) SA ใน project workflow ถูก block เมื่อ BA output ไม่มี AC; (5) stored workflow ที่มี key ไม่รู้จักไม่ถูก migrate เงียบ ๆ
- **Breaking:** project ที่มีข้อมูลผิดข้างต้นจะเริ่มรอบไม่ได้จนกว่าผู้ใช้แก้เอง ไม่มีการแก้ข้อมูลอัตโนมัติ
- **Migration Requirement:** workflow ที่เก็บไว้ซึ่งมี dependency key ไม่รู้จัก ต้องบันทึกใหม่ผ่าน Workflow UI

## H. Runtime Efficiency

Runtime LLM calls เพิ่ม = **0**; Agent invocation ใน test ใช้ mock runner เท่านั้น Shared policies ที่ใช้ซ้ำ: `approvalPolicy`, `validApprovedRequirements`, `validQaArtifact`, `taskWarnings`, `validWorkflow`; เพิ่มฟังก์ชันตรวจ 2 ตัว (`approvalDecisionOf`, `validSavedTeam`) ที่แทน inline logic ซ้ำสองแห่ง ไม่มีการวัด token จริง จึงไม่อ้างเปอร์เซ็นต์

## I. Limitations and Decisions

- PRODUCTION_NOT_VERIFIED: ไม่มี production evidence
- **Decisions ที่ทำเอง (ต้องยืนยัน):** (1) ยึด build-bound policy ของ `validQaArtifact` สำหรับ planning artifact; (2) ไม่บังคับ backend/frontend-unit evidence; (3) จำกัด H3 ที่ project workflow run; (4) ถอนกฎ duplicate-disabled; (5) คง migration ที่รีเซ็ต edges ของ config ที่มี key ครบ
- **Open Business Rules:** cross-build reuse ของ planning artifacts, evidence ของ unit tests ก่อน Review, legacy build flag (M2)
- ไม่ได้ทำ: Atomic admission, worker lease, idempotency (Phase 3); race ระหว่าง POST สองครั้งยังเป็น Phase 3 Requirement
- QA admission guard ปฏิเสธเฉพาะเมื่อ **ทุก** QA task ใน scope ถูกบล็อก ไม่ใช่ทีละ task (ผสมกับ stage อื่นยังเริ่มได้ และ worker บล็อกรายงานตามเดิม)
- Tests ที่ไม่ได้เขียนแยกเพิ่ม: Legacy QA artifact, wrong project/revision ของ QA (มีอยู่แล้วใน resolveQaData และ test เดิม), wrong producer / stale AC ของ H3, config duplicate task id (ตรวจโดย registry test เดิม)

## J. Final Decision

**CONDITIONAL GO** สำหรับการเสนอ Phase 3 (ไม่เริ่มอัตโนมัติ รอ approval)

เหตุผลจากหลักฐาน: อาการ HIGH ทั้ง 4 ที่ audit ระบุ reproduce ได้ก่อนแก้และถูกบล็อกทุกเส้นทางหลังแก้ (Invalid Input → Agent invocation 0), positive cases ผ่าน, 83/83 tests, tsc และ build ผ่าน, DAG ไม่เปลี่ยน, Runtime LLM เพิ่ม 0, ไม่มี UI เปลี่ยน

เงื่อนไข: (1) ผู้ใช้ตัดสิน Open Business Rule ข้อ backend/frontend-unit evidence และ cross-build reuse ก่อนทำ Worker-side recheck ของ Phase 3 ถ้าถือว่าเป็น blocker ให้ตีเป็น **NO-GO** จนกว่าจะตัดสิน; (2) ผล FIXTURE_VERIFIED เท่านั้น ยังไม่มี Production verification; (3) Lint ไม่ได้ยืนยัน

**หยุดที่นี่ รอ User Approval ไม่เริ่ม Phase 3**
