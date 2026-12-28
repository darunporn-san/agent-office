# Phase 2.4 — Final Business Decisions Implementation

อ้างอิง: [closure report](agent-dependency-phase-2.4-closure-report.md) ผลทั้งหมด **FIXTURE_VERIFIED / PRODUCTION_NOT_VERIFIED** (temp DB, mock child process, mock runner และ mock test executor ไม่มีการรัน test command จริง ไม่เรียก LLM)

## 1. Decision 1 — Unit Test Evidence (Option A) Implementation

| ส่วน | ไฟล์ | หน้าที่ |
|---|---|---|
| Evidence contract + validator + scope policy | [src/data/unit-evidence.ts](../src/data/unit-evidence.ts) | ใช้ร่วมกันระหว่าง engine และ readiness (ไม่มี node-only dependency เพราะถูก import จาก client bundle) |
| Deterministic test runner | [orchestrator/unit-test-runner.ts](../orchestrator/unit-test-runner.ts) | รัน command จาก config → อ่านผลจาก framework → เขียน evidence + log |
| Engine gates | [workflow-engine.ts](../orchestrator/workflow-engine.ts) | `startUnitTests`, `unitGate` (Review completion, QA dispatch) |
| Readiness | [readiness.ts](../src/data/readiness.ts), [readiness-snapshot.ts](../src/lib/readiness-snapshot.ts) | อ่าน/ตรวจ evidence ไฟล์จริง, start-vs-completion semantics |
| Registry | [dependency-registry.ts](../src/data/dependency-registry.ts) | `completionGates` (review/security ← backend-unit/frontend-unit) |

### Unit Test Evidence Contract
`unit-test-evidence-<scope>.json` ใน `.agent-office/artifacts/`: `projectId, runId, requirementVersion, taskId (<scope>-unit), scope, command, cwd, framework, exitCode, testCount, passed, failed, skipped, artifactRef, artifactHash (sha256 ของ log), sourceHash (sha256 ของ handoff dev ที่ถูกทดสอบ), targetBuild, status, reason?, finishedAt` ไม่มี `attemptId` เพราะระบบยังไม่มีแนวคิด attempt ระดับ task ของ dev stage

**VERIFIED เมื่อ:** exit 0, `testCount ≥ 1`, `passed ≥ 1`, `failed = 0`, `passed + skipped ≤ testCount`, hash ของ log/source เป็น hex 64 ตัว และ identity ตรง exit 0 อย่างเดียวไม่พอ (ตรวจแล้ว: 0 tests, เฉพาะ skipped และ summary อ่านไม่ได้ → `UNVERIFIED`)
สถานะอื่น: `FAILED`, `TIMEOUT`, `UNVERIFIED`, `BLOCKED` (ไม่มี command / command ไม่ถูกต้อง / cwd นอกโปรเจกต์ / รันไม่ได้) พร้อม `reason`

อ่านผลจากเฟรมเวิร์กจริง: `node-test` (สรุป `tests/pass/fail/skipped`) และ `jest-json` (`numTotalTests` ฯลฯ) เฟรมเวิร์กอื่นต้องเพิ่ม parser ก่อน (ไม่เดาจำนวน)

### Test Command Configuration
- เก็บใน `WorkflowConfig.unitTests` ราย project: `{ backend?: {framework, command[], cwd?, timeoutMs}, frontend?: ... }` โครงสร้างเดิมของ workflow (ไม่เพิ่มตาราง/คอลัมน์ DB) ผ่าน `validWorkflow` ทุกขอบเขต (PUT, engine snapshot)
- **ตรวจก่อนสร้าง config ใหม่:** ใน repo ไม่มี test config ต่อ project; script `agent:test` ของ repo นี้เองไม่ใช่ของ project ผู้ใช้ จึงไม่มีอะไรให้ reuse และ **ไม่ discover/รัน `package.json` ของ project อัตโนมัติ** (เป็น untrusted)
- Validation: command เป็น argv (ไม่มี shell string), executable อยู่ใน allow list (`node, npm, npx, pnpm, yarn, python, python3, pytest, dotnet, go, cargo, mvn, gradle`), ไม่มี control character, ≤20 args, cwd เป็น relative และห้าม `..`/absolute, timeout 1–1800 วินาที, framework อยู่ใน enum
- Execution: ไม่ใช้ shell (Windows: ใช้ shell เฉพาะ npm/pnpm/yarn ที่ args เป็น token ปลอดภัยเท่านั้น), env ของ child เป็น allow list (ไม่รับ API key/token ของ orchestrator), บังคับ timeout/maxBuffer, log ผ่าน `redact` (ค่า env ที่ชื่อมี KEY/TOKEN/SECRET/PASSWORD และรูปแบบ `sk-…`)
- **ไม่มี UI สำหรับตั้งค่า** (ตั้งผ่าน `PUT /api/projects/:id/workflow`; canvas ส่ง config ทั้งก้อนกลับจึงไม่ทำให้ `unitTests` หาย) หากต้องการหน้าตั้งค่า ต้องเสนอแผนและรออนุมัติตามที่กำหนด
- Reuse: evidence ในรอบเดียวกันจะถูก reuse เมื่อ identity, `sourceHash`, command และ hash ของ log ตรงทั้งหมด การ reuse ข้ามรอบ (resume/รอบใหม่) **ยังไม่ทำ** (ดู Limitations)

### Review Start / Completion Policy
- **Start:** เหมือนเดิม Reviewer เริ่มได้เมื่อ stage backend/frontend completed (ไม่รอ test) ทั้งใน engine และ readiness (`completionGates`)
- **Parallel:** test run เริ่มทันทีที่ dev stage สำเร็จและทำงานคู่กับ Reviewer ทดสอบว่า Reviewer ถูก dispatch ขณะ test ยังไม่จบ
- **Completion:** Review (และ security ใน stage เดียวกัน) ที่ได้ `completed` จะถูกเปลี่ยนเป็น `blocked` พร้อมเหตุผล `Unit test evidence required: <scope>-unit · <reason>` ถ้า scope ที่ต้องใช้ไม่มี evidence ที่ VERIFIED Reviewer ถูกเรียกครั้งเดียวเสมอ ไม่มี agent เพิ่ม ไม่ส่ง log เต็มให้ Reviewer (เก็บเป็น artifact reference)
- **Scope:** ต้องใช้เมื่อ role เปิด, stage ถูก request และ task `<scope>-unit` ไม่ถูกปิด ปิด `backend-unit`/`frontend-unit` ใน workflow = ไม่อยู่ใน scope (ตาม Existing Scope Policy) QA-only ไม่ต้องใช้

### QA Dispatch Policy
QA execution ที่ต้องใช้ build (`testable-build`, `integrated-build`, `integrated-components`, `api-ready`, `ui-ready`) ต้องผ่าน gate เดียวกันก่อน dispatch ไม่เช่นนั้น `blocked: Missing dependencies: unit test evidence · …` และ **QA agent ไม่ถูกเรียก** Readiness ใช้กฎเดียวกัน (บล็อกด้วย `MISSING_ARTIFACT` ชื่อ `backend-unit`/`frontend-unit`)

### DAG Changes
**ไม่มีการเปลี่ยน graph:** Task 37 nodes / 53 edges, Execution Unit 27 / 39, circular 0, registry issues 0 (graph.mjs ของ 2.3) เปลี่ยนเฉพาะ *semantics* ของ edge: `review|security ← backend-unit|frontend-unit` จาก "start gate ที่ถูก bypass" เป็น "completion gate ที่บังคับจริง" (Before/After ใน closure report ข้อ 3) และ agent flag `backendUnit`/`frontendUnit` ไม่ใช่ evidence อีกต่อไป

## 2. Decision 2 — Workflow Migration (Fingerprint-only)

- [workflow.ts](../src/data/workflow.ts): `migrateWorkflow` ยอมรับเฉพาะ (ก) config ที่ใช้ legacy ids ที่ลงทะเบียนไว้ (สัญญาเดิม) และ (ข) task ปัจจุบันที่ edges ตรงกับ template หรือตรงกับ `LEGACY_EDGE_FINGERPRINTS` ที่มีหลักฐานจริง — **มี 2 template:** (A) `test-report` รุ่นก่อน (มีใน qa-tasks.test.ts) และ (B) QA execution tasks ที่รอ `review` ด้วย (หลักฐาน: workflow ที่เก็บไว้จริงของ project "Test" ซึ่งถูกปฏิเสธโดยผิดพลาดในรอบแรกและแก้แล้ว) ตรวจแบบ template ทั้งก้อน: edges ทั้งหมดต้องตรง template ปัจจุบันหรือตรง template เก่าเดียวกัน การผสม/แก้บางส่วนถูกปฏิเสธ ไม่สร้าง fingerprint สมมติ
- Unknown dependency/disabled id, edges แบบ custom, circular → `Invalid stored workflow` (ไม่ reset) Readiness คืน 409 `INVALID_WORKFLOW` + suggestedAction "Review Workflow Configuration" (UI เดิม map ไว้แล้ว) Admission คืน 409 `INVALID_WORKFLOW · …` ไม่มี launch
- ไม่ write-back: ทดสอบว่า JSON ใน DB ไม่เปลี่ยนหลัง readiness + start ที่ถูกปฏิเสธ
- **Migration Impact:** project ที่เก็บ workflow ที่ edges ผิดจาก template (รวม custom/วน) และไม่ตรง fingerprint จะ **เริ่มรอบไม่ได้** จนกว่าผู้ใช้บันทึก workflow ใหม่ผ่าน Workflow canvas (เดิมถูก reset เงียบๆ) ผมไม่มีข้อมูล production จึงยืนยันจำนวน project ที่ได้รับผลไม่ได้ ถ้ามี template รุ่นเก่าอื่นให้ส่ง edges มาเพิ่ม fingerprint

## 3. Decision 3 / 4 — สถานะ

- Cross-build reuse: ไม่เปลี่ยน (build-bound) เลื่อน Phase 4
- M1: Phase 3 Worker-side recheck / Phase 4 · M2: ไม่ถือ legacy flag เป็น build identity อัตโนมัติ (ไม่เปลี่ยนโค้ดรอบนี้) ต้องเสนอ policy ที่ตรวจสอบได้ใน Phase 3 · M3, L1: Deferred
- **ตรวจว่า M1/M2 ทำให้ Required Evidence Validation ผิดจริงหรือไม่:** ไม่พบในรอบนี้ evidence ของ unit test ตรวจ identity/hash/source/build จากไฟล์จริง ไม่พึ่ง metadata เดี่ยว M2 ยังเป็นความเสี่ยงของ QA build input (flag `testableBuild`) ไม่ใช่ของ unit evidence → **ไม่รายงานเป็น Blocker** แต่ต้องอยู่ใน scope Phase 3

## 4. Token Usage / Runtime LLM Calls

Runtime LLM calls เพิ่ม = **0** ไม่มี agent ใหม่ ไม่มี agent เรียกซ้ำเพื่อสร้าง evidence (ทดสอบ: ไม่มี agent task ชื่อ `*unit*` และ Reviewer = 1 ครั้ง) ไม่ส่ง log เต็มเข้า agent ไม่มีการวัด token จริง จึงไม่อ้างเปอร์เซ็นต์

## 5. Test Results

| รายการ | ผล |
|---|---|
| Baseline | 85 |
| **รวมหลังแก้** | **99 total, 99 passed, 0 failed, 0 skipped** |
| Type check | exit 0 |
| Production build | exit 0 (พบ error `node:crypto` ใน client bundle ระหว่างทำ แก้โดยย้าย hash helper ไป [unit-test-runner.ts](../orchestrator/unit-test-runner.ts)) |
| DAG | 37/53 และ 27/39 ไม่เปลี่ยน |
| Lint / Browser | NOT_VERIFIED (ไม่มี script) / NOT_RUN (ไม่มี UI change) |

Targeted tests ใหม่ (ไฟล์: [unit-evidence.test.ts](../tests/orchestrator/unit-evidence.test.ts), [workflow-engine.test.ts](../tests/orchestrator/workflow-engine.test.ts), [readiness.test.ts](../tests/orchestrator/readiness.test.ts), [phase24-remediation.test.ts](../tests/orchestrator/phase24-remediation.test.ts), [workflow-migration.test.ts](../tests/orchestrator/workflow-migration.test.ts)):

| รายการที่ร้องขอ | ครอบคลุมโดย |
|---|---|
| Full-stack / QA-only | engine: "full-stack runs both scopes", "qa-only" (exec = 0) |
| Backend-only / Frontend-only | **ระดับ policy:** `requiredUnitScopes` (unit-evidence.test.ts) **ไม่ใช่ end-to-end ของ engine** — ดู Limitations |
| Valid / Missing / Failed / Zero / Invalid evidence, Timeout, Missing command | unit-evidence.test.ts + engine tests |
| Wrong revision / build / source | unit-evidence.test.ts (validator) + readiness: wrong source และ log ถูกแก้ → UNVERIFIED |
| Reviewer Start / Review Gate / QA Gate | engine tests (parallel dispatch, blocked พร้อมเหตุผล, QA agent ไม่ถูกเรียก) + readiness |
| Known / Unknown fingerprint, Circular, Custom edges, Unknown dependency | workflow-migration.test.ts + Web admission/readiness ใน phase24 |

## 6. Files Changed

ใหม่: `src/data/unit-evidence.ts`, `orchestrator/unit-test-runner.ts`, `tests/orchestrator/unit-evidence.test.ts` · แก้: `orchestrator/workflow-engine.ts` (gates + พารามิเตอร์ที่ 5 `unitExec` สำหรับ mock), `src/data/{workflow,readiness,dependency-registry}.ts`, `src/lib/readiness-snapshot.ts`, tests (readiness, workflow-engine, phase24, workflow-migration) ไม่มีการแก้ UI/CSS/prompt/model/DB schema/DAG edges และไม่มี git commit

**Fixture ที่ปรับ (ไม่ลด assertion):** readiness.test.ts ให้ unit evidence เป็น record จริงแทน flag; workflow-engine "project selection" ใส่ `unitTests` + mock executor

## 7. Breaking Changes & Migration Requirements

1. **Review completion และ QA ที่ต้องใช้ build จะ BLOCKED สำหรับ project ที่มี backend/frontend แต่ยังไม่ตั้ง `unitTests`** (ตามนโยบายที่อนุมัติ: ไม่มี command → BLOCKED) ทางออก: ตั้ง `workflow.unitTests` ต่อ scope หรือปิด task `backend-unit`/`frontend-unit` (ออกจาก scope)
2. Agent flag `backendUnit`/`frontendUnit` ไม่เป็น evidence
3. Stored workflow ที่ edges ไม่ตรง template/fingerprint จะถูกปฏิเสธ (ข้อ 2)
4. ทุกข้อใน closure report ข้อ 2 (SA ต้องมี AC) ยังมีผล

## 8. Remaining Findings / Limitations

- Unit gate ใช้เฉพาะ **project workflow run** (มี snapshot/config) Legacy CLI ไม่มี trusted project config จึงไม่บังคับ (ต่างจาก AC policy ที่ใช้ทั้งสองทาง) — ถ้าต้องการให้ CLI ใช้เหมือนกัน ต้องตัดสินแหล่ง config สำหรับ CLI (**คำถามที่เปิดอยู่**)
- ไม่มี end-to-end test ของ engine แบบ backend-only/frontend-only: Reviewer ที่มีเพียง dev role เดียวถูกบล็อกอยู่แล้วด้วย `taskWarnings` เดิม (parent unit task ของอีก role ไม่มี) ซึ่งเป็นพฤติกรรมก่อนหน้า ไม่ใช่ผลของรอบนี้ และไม่ได้แก้เพราะอยู่นอกขอบเขตที่อนุมัติ
- ไม่มี cross-run reuse ของ evidence; ไม่มี `attemptId`; framework ที่รองรับมี 2 ชนิด
- ไม่ได้รัน test command จริงของ project ใดๆ (mock เท่านั้น) และไม่มี production evidence
- รายงาน M1/M2/M3/L1 ตามข้อ 3 ไม่มี Critical/High ที่ reproduce ได้

## 9. Phase 3 Decision

**CONDITIONAL GO**

- ปิดแล้ว: Required Unit Test Evidence ไม่ถูก bypass ใน project workflow (Registry = Engine = Readiness); Invalid workflow ไม่สามารถเริ่มได้และไม่ถูก reset; H1–H4 ไม่ regress; 99/99, tsc, build, DAG ผ่าน; Runtime LLM เพิ่ม 0
- เงื่อนไข: (1) ยืนยันว่า Legacy CLI ได้รับการยกเว้น unit gate ตามเหตุผลข้างต้น หรือกำหนดแหล่ง config สำหรับ CLI; (2) จัดการ Breaking Change #1 (ตั้ง `unitTests` หรือปิด unit task) ก่อนใช้งานจริง; (3) M2 policy ต้องอยู่ใน Phase 3 worker-side recheck; (4) ทั้งหมดเป็น FIXTURE_VERIFIED ยังไม่มี production verification

**หยุดแล้ว ไม่เริ่ม Phase 3**
