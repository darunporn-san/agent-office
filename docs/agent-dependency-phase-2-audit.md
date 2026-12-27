# Post-Phase 2 Verification & DAG Architecture Audit

## A. Executive Summary

**CONDITIONAL GO** สำหรับ Phase 3 หลังผ่านเงื่อนไขใน H เท่านั้น ระบบปัจจุบันเป็น **Hybrid Architecture** มี DAG จริงทั้งระดับ Task และ Execution Unit และรันขนานตาม Dependency บางส่วนภายใต้ Stage barrier, Approval และ QA lock

- Phase 1 — Registry และ Pure Evaluator ใช้งานได้ ครบ 37 Task หลักฐานความสำเร็จราย Task ยังไม่ครบ
- Phase 2 — PARTIAL ตามผลตรวจ API และ UI binding มีอยู่จริง ยังขาดการยืนยันภาพและ interaction บนเบราว์เซอร์
- DAG compliance — โครงสร้างผ่านทั้งสองระดับ การ dispatch ยังใช้กฎของ Workflow Engine เอง จึงยังรับรองความสอดคล้องระหว่าง READY กับงานที่เริ่มจริงไม่ได้
- ตรวจจาก docs/agent-dependency-design.md §1–18, docs/agent-dependency-phase-2-report.md, รายงาน Phase 1 ในบทสนทนา และโค้ดปัจจุบัน ไม่พบรายงาน Phase 1 แยกใน docs ใช้ผลทดสอบใหม่ประกอบ ไม่เรียก Agent จริงและไม่แก้ Application Source

## B. Architecture Comparison

| Phase / Feature | Design และผลตรวจ Implementation | หลักฐาน / Gap | Status |
|---|---|---|---|
| 1 Registry | รวม TASKS, QA_TASKS และ Stage ผ่าน workflowStagesFor | src/data/dependency-registry.ts:92–131 ครบ 37 | IMPLEMENTED |
| 1 Graph | ตรวจ Task และ Unit หลังรวม Stage | validateGraph และการตรวจ Kahn อิสระใน C | IMPLEMENTED |
| 1 Inputs / Evidence | ตรวจ input, artifact, approval, producer, version และ active state | src/data/readiness.ts:110–291 ขาดหลักฐานบางชนิดและ optional policy บางส่วน | PARTIALLY_IMPLEMENTED |
| 1 Central policy | คาดให้ใช้กฎเดียว | src/data/workflow.ts:109, orchestrator/workflow-engine.ts:278, orchestrator/qa-tasks.ts:14 กับ evaluator ยังแยกกัน | DESIGN_DEVIATION |
| 1 Team / Scope | enabled, disabled, qaInScope และ QA defaults | src/data/qa.ts, src/data/workflow.ts:72 ไม่มี scope ใหม่สำหรับ development | IMPLEMENTED |
| 2 Snapshot / API | เก็บข้อมูลจริง ส่งสถานะและคำแนะนำ | src/lib/readiness-snapshot.ts:44–212 ยังขาด derived build evidence บางกรณี | PARTIALLY_IMPLEMENTED |
| 2 Agent Office / Canvas | ใช้ผล API ในสถานะและ Tooltip เดิม | src/components/AgentOffice.tsx:383–400, WorkflowCanvas.tsx:142–177 | IMPLEMENTED |
| 2 Follow Run / Refresh | แยก active run กับเริ่มใหม่ ใช้ polling เดิม | ทดสอบ helper และ SSR เท่านั้น ดู E | PARTIALLY_IMPLEMENTED |
| 2 Visual preservation | เปรียบเทียบ baseline กับภาพหลังแก้ | ไม่มี baseline หรือเครื่องมือภาพใน repo | NOT_VERIFIED |
| 3 Central admission / worker recheck | ใช้ snapshot เดียวก่อนจองและก่อนเริ่มงาน | reserveLaunch มีอยู่เดิม ยังไม่ผูก readiness | NOT_IMPLEMENTED |
| 3 Transaction / idempotency | จองและป้องกันซ้ำระดับ unit | มี transaction ระดับ project สำหรับ Web เท่านั้น | PARTIALLY_IMPLEMENTED |
| 4 Lineage / invalidation | ตรวจผลกระทบตาม input และ selective rerun | มี version, hash และ impact เดิม ยังไม่มี lineage ครบ | OUT_OF_SCOPE |
| 4 Scope opt-in | กำหนดขอบเขต development แยก QA | ยังใช้ QA mode เดิม | OUT_OF_SCOPE |
| 5 Run Agent / Task / All / Auto และ scheduler | เลือก READY และประเมินลูกใหม่จาก registry | มี dispatch เดิมตาม Stage และ QA | OUT_OF_SCOPE |

Phase 3–5 เป็นงานตามแผนภายหลัง ไม่นับเป็น Phase 2 regression

## C. Actual Dependency Graph

### Coverage

อ่าน dependencyRegistry.rules และ dependencyRegistry.units ด้วย Node โดยตรง ตัวเลขตรงกับ Design ไม่มี Task เพิ่มหรือลด

| Agent | Task | จำนวน |
|---|---|---:|
| ba | analysis, criteria | 2 |
| sa | system, contract, database | 3 |
| ux-ui | flow, design | 2 |
| backend | api, db, backend-unit | 3 |
| frontend | ui, integration, frontend-unit | 3 |
| reviewer | review, security | 2 |
| devops | environment, ci | 2 |
| tester | QA_TASKS ทั้งหมดตามกราฟด้านล่าง | 20 |

รวม Workflow 17 และ QA 20 ตรวจครบทุก ID และทุก edge ใน tests/orchestrator/readiness.test.ts:33,125,200 พบ registry.issues ว่าง ไม่มี duplicate, unknown ID, missing stage producer หรือ self-edge ใน template ปัจจุบัน

ใช้ Kahn โดยเลือกทุก node ที่ parent ถูกนำออกหมดแล้วทีละชั้น ตรวจจำนวน node ที่นำออกเท่ากับจำนวนทั้งหมด เส้นลูกศรชี้จาก producer ไป consumer ใช้ underscore ใน Mermaid ID และแสดงชื่อจริงใน label

### Task DAG — 37 nodes / 53 edges

```mermaid
flowchart LR
  analysis["analysis"] --> criteria["criteria"]
  criteria["criteria"] --> system["system"]
  system["system"] --> contract["contract"]
  system["system"] --> database["database"]
  criteria["criteria"] --> flow["flow"]
  flow["flow"] --> design["design"]
  contract["contract"] --> api["api"]
  database["database"] --> db["db"]
  api["api"] --> backend_unit["backend-unit"]
  db["db"] --> backend_unit["backend-unit"]
  design["design"] --> ui["ui"]
  ui["ui"] --> integration["integration"]
  contract["contract"] --> integration["integration"]
  ui["ui"] --> frontend_unit["frontend-unit"]
  integration["integration"] --> frontend_unit["frontend-unit"]
  backend_unit["backend-unit"] --> review["review"]
  frontend_unit["frontend-unit"] --> review["review"]
  backend_unit["backend-unit"] --> security["security"]
  frontend_unit["frontend-unit"] --> security["security"]
  system["system"] --> environment["environment"]
  environment["environment"] --> ci["ci"]
  criteria["criteria"] --> requirement_review["requirement-review"]
  criteria["criteria"] --> test_plan["test-plan"]
  criteria["criteria"] --> functional_test_cases["functional-test-cases"]
  contract["contract"] --> api_test_cases["api-test-cases"]
  design["design"] --> ui_test_cases["ui-test-cases"]
  contract["contract"] --> integration_test_cases["integration-test-cases"]
  flow["flow"] --> e2e_test_cases["e2e-test-cases"]
  design["design"] --> e2e_test_cases["e2e-test-cases"]
  functional_test_cases["functional-test-cases"] --> automation_test_prep["automation-test-prep"]
  functional_test_cases["functional-test-cases"] --> functional_test["functional-test"]
  api_test_cases["api-test-cases"] --> api_test["api-test"]
  api["api"] --> api_test["api-test"]
  ui_test_cases["ui-test-cases"] --> ui_test["ui-test"]
  ui["ui"] --> ui_test["ui-test"]
  integration_test_cases["integration-test-cases"] --> integration_test["integration-test"]
  e2e_test_cases["e2e-test-cases"] --> e2e_test["e2e-test"]
  ui["ui"] --> accessibility_test["accessibility-test"]
  ui["ui"] --> visual_regression_test["visual-regression-test"]
  criteria["criteria"] --> performance_test["performance-test"]
  api_test["api-test"] --> retest["retest"]
  ui_test["ui-test"] --> retest["retest"]
  api_test["api-test"] --> test_report["test-report"]
  ui_test["ui-test"] --> test_report["test-report"]
  integration_test["integration-test"] --> test_report["test-report"]
  accessibility_test["accessibility-test"] --> test_report["test-report"]
  visual_regression_test["visual-regression-test"] --> test_report["test-report"]
  performance_test["performance-test"] --> test_report["test-report"]
  analytics_test["analytics-test"] --> test_report["test-report"]
  regression["regression"] --> test_report["test-report"]
  retest["retest"] --> test_report["test-report"]
  e2e_test["e2e-test"] --> test_report["test-report"]
  functional_test["functional-test"] --> test_report["test-report"]
```

Topological layers ก่อนกรอง scope

1. analysis, analytics-test, regression
2. criteria
3. system, flow, requirement-review, test-plan, functional-test-cases, performance-test
4. contract, database, design, environment, automation-test-prep, functional-test
5. api, db, ui, ci, api-test-cases, ui-test-cases, integration-test-cases, e2e-test-cases
6. backend-unit, integration, api-test, ui-test, integration-test, e2e-test, accessibility-test, visual-regression-test
7. frontend-unit, retest
8. review, security, test-report

Roots คือ analysis, analytics-test, regression ส่วน leaves คือ review, security, ci, requirement-review, test-plan, automation-test-prep, test-report ไม่มี isolated node ทั้งสาม root เป็นอิสระเชิงกราฟ แต่ analytics-test และ regression ต้องมี input และผ่าน approval ตาม policy

### Execution Unit DAG — 27 nodes / 39 edges

```mermaid
flowchart LR
  ba["ba"] --> sa["sa"]
  ba["ba"] --> ux_ui["ux-ui"]
  sa["sa"] --> backend["backend"]
  ux_ui["ux-ui"] --> frontend["frontend"]
  sa["sa"] --> frontend["frontend"]
  backend["backend"] --> review["review"]
  frontend["frontend"] --> review["review"]
  sa["sa"] --> devops["devops"]
  ba["ba"] --> requirement_review["requirement-review"]
  ba["ba"] --> test_plan["test-plan"]
  ba["ba"] --> functional_test_cases["functional-test-cases"]
  sa["sa"] --> api_test_cases["api-test-cases"]
  ux_ui["ux-ui"] --> ui_test_cases["ui-test-cases"]
  sa["sa"] --> integration_test_cases["integration-test-cases"]
  ux_ui["ux-ui"] --> e2e_test_cases["e2e-test-cases"]
  functional_test_cases["functional-test-cases"] --> automation_test_prep["automation-test-prep"]
  functional_test_cases["functional-test-cases"] --> functional_test["functional-test"]
  api_test_cases["api-test-cases"] --> api_test["api-test"]
  backend["backend"] --> api_test["api-test"]
  ui_test_cases["ui-test-cases"] --> ui_test["ui-test"]
  frontend["frontend"] --> ui_test["ui-test"]
  integration_test_cases["integration-test-cases"] --> integration_test["integration-test"]
  e2e_test_cases["e2e-test-cases"] --> e2e_test["e2e-test"]
  frontend["frontend"] --> accessibility_test["accessibility-test"]
  frontend["frontend"] --> visual_regression_test["visual-regression-test"]
  ba["ba"] --> performance_test["performance-test"]
  api_test["api-test"] --> retest["retest"]
  ui_test["ui-test"] --> retest["retest"]
  api_test["api-test"] --> test_report["test-report"]
  ui_test["ui-test"] --> test_report["test-report"]
  integration_test["integration-test"] --> test_report["test-report"]
  accessibility_test["accessibility-test"] --> test_report["test-report"]
  visual_regression_test["visual-regression-test"] --> test_report["test-report"]
  performance_test["performance-test"] --> test_report["test-report"]
  analytics_test["analytics-test"] --> test_report["test-report"]
  regression["regression"] --> test_report["test-report"]
  retest["retest"] --> test_report["test-report"]
  e2e_test["e2e-test"] --> test_report["test-report"]
  functional_test["functional-test"] --> test_report["test-report"]
```

1. ba, analytics-test, regression
2. sa, ux-ui, requirement-review, test-plan, functional-test-cases, performance-test
3. backend, frontend, devops, api-test-cases, ui-test-cases, integration-test-cases, e2e-test-cases, automation-test-prep, functional-test
4. review, api-test, ui-test, integration-test, e2e-test, accessibility-test, visual-regression-test
5. retest
6. test-report

Roots เหมือน Task DAG ส่วน leaves คือ review, devops, requirement-review, test-plan, automation-test-prep, test-report ไม่มี isolated node ตัด 12 internal edges ตอนรวม Stage แล้ว deduplicate 2 edges ที่ซ้ำกัน QA ใช้ Task ID เป็น unit โดยตรง แม้ชื่อชน legacy Stage กราฟนี้เป็น registry ของ project workflow ก่อนเลือกทีมและ scope ส่วน legacy STAGES มีเส้นทางต่างออกไป

### Negative fixtures

- เพิ่ม analysis → analysis ได้ CIRCULAR_DEPENDENCY พร้อม path analysis, analysis
- ให้ system รอ flow และ design รอ system กราฟ Task ยัง acyclic แต่กราฟ Unit ตรวจพบ sa → ux-ui → sa
- เพิ่ม parent unknown ได้ MISSING_DEPENDENCY และเพิ่ม Task ซ้ำได้ INVALID_TEAM พร้อม duplicate-task
- ปิดทุก Agent ได้ INVALID_TEAM ปิด producer โดยไม่มีผลทดแทนได้ MISSING_PRODUCER ตาม unit test
- ทดสอบ defaultWorkflow ด้วยทุก role enabled และ projectType existing ได้จำนวน Task / Unit ที่ applicable เป็น full-stack 34/24, frontend-only 29/19, api-only 26/16, qa-only 34/24 ทุกกรณีไม่มี registry issue ตัวเลขรวม development ที่เปิดอยู่ เพราะ mode เป็น QA configuration
- Optional Stage และทางเลือกเมื่อปิด producer มีใน workflow-engine.ts:281–283 และ readiness.ts:250–265 ขอบเขตต่างกัน ดู F1

## D. Parallel Execution Matrix

หลักฐานจาก orchestrator/workflow-engine.ts:70–119, 278–344, 651–752 และ orchestrator/qa-tasks.ts:14–99 แยกความสามารถตาม Design, evaluator และ dispatch จริง

| งาน | Dependency | Design | Readiness | Execution จริงและข้อจำกัด |
|---|---|---|---|---|
| BA | requirement.md | เริ่มก่อนสายหลัก | analysis พร้อมได้แม้ criteria รอภายใน | await BA หนึ่ง Stage ก่อนสายอื่น |
| SA และ UX/UI | BA, criteria, approval | ขนาน | system และ flow พร้อมแยกกัน | project workflow ใช้ Promise.all ของ parent แล้วเริ่มทั้งสองสายได้ หลัง requirement-review ที่เลือกและ approval เมื่อมีงานถัดไป |
| QA planning | criteria, contract หรือ design ตาม Task | ขนานเมื่อ input ครบ | ตรวจราย Task | dispatchQa รอ promise ของ parent แล้วตรวจ qaInputs จำกัด planning 3 งาน requirement-review เป็น barrier ก่อน approval |
| Backend / Frontend | SA / SA และ UX | ขนานตามสาย | api, db, ui, integration มีเงื่อนไขแยก | backend รอ SA ทั้ง Stage ส่วน frontend รอ SA และ UX ทั้ง Stage backend เริ่มได้ก่อน UX เสร็จ |
| QA Test Cases | contract, flow, design หรือ criteria | ซ้อน development | พร้อมตาม Task | รอ Stage ต้นทางทั้งชุด แล้วซ้อน development ได้ legacy test-cases อยู่ใน development group |
| Review / Security | backend-unit และ frontend-unit | หลังสายที่เกี่ยวข้อง | ต้องมีหลักฐาน unit ทั้งสองสายหรือทางเลือกที่รองรับ | review รอ backend และ frontend ที่เลือก ทำสองงานใน invocation เดียว มีข้อยกเว้นเมื่อไม่เลือกสาย |
| QA execution | cases และ build evidence ตามงาน | หลัง build พร้อม | ตรวจ artifact และ upstream | งานที่ใช้ buildInputs รอ frontend, backend, review ที่ลงทะเบียนไว้ แล้วใช้ executionLock ทีละงาน |
| Regression / Test Report | regression-scope และ target-build / execution-results และผลที่เลือก | ตาม policy | regression เป็น root ส่วน report รอผลตาม graph | completion รอ QA promises ก่อนหน้าทั้งหมดและใช้ lock เดียวกัน legacy regression ตาม test ส่วน report ถูกข้ามใน loop นี้ |
| DevOps | SA | ขนาน development | environment หลัง system | project workflow รอ SA แล้วเริ่มได้พร้อม backend |

เมื่อไม่มี workflow รายโปรเจกต์ engine ใช้ STAGES ตามลำดับและ await Promise.all ของ parallelGroup ทั้งกลุ่ม เป็น barrier ที่กว้างกว่า project workflow ส่วน automation-test-prep รอ QA ที่ลงทะเบียนก่อนหน้าทั้งหมดด้วย ไม่มี global concurrency limit ข้าม Agent และไม่มี lock แยกตาม path ของไฟล์ใน dispatch ที่ตรวจ

**สิ่งที่ยังไม่ได้ implement** คือ scheduler ที่ใช้ผล READY จาก registry เลือกงานได้ทุกระดับทันทีเมื่อ parent สำเร็จ รวมถึงการจัดสรร resource ตาม write set การรันขนานในตารางเป็นความสามารถตามโค้ด ยืนยัน concurrent execution ด้วย fixture เฉพาะ QA planning ใน tests/orchestrator/qa-tasks.test.ts:152

### Shared Stage และ Token

BA รวม analysis + criteria, SA รวม system + contract + database, UX รวม flow + design, reviewer รวม review + security ส่วน backend, frontend และ devops รวม Task ภายใน role เช่นกัน stageTasks และ executeStage ส่งรายการ Task ที่เปิดให้ invocation เดียวตามปกติ ไม่พบการเรียกแยกราย Task ใน Stage เดียว Retry, bug-fix และ force อาจเรียกเพิ่มตาม flow เดิม

workflow-engine.ts:415–434 ตรวจ inputHash และ reusable handoff มี regression test ยืนยันการ reuse เมื่อ input เท่าเดิม context-builder.ts ใช้ requirementSlice และข้อมูลเฉพาะ role ไม่มีการวัด token จริงหรือพิสูจน์ว่า context ทุกกรณีไม่มีส่วนซ้ำ Readiness ใช้ TypeScript, JSON, metadata และ hash ไม่มีการเรียก runner หรือ LLM ในเส้นทางประเมิน

## E. Verification Results

| หัวข้อ | ผลและขอบเขต |
|---|---|
| Readiness | Unit tests ครอบคลุม missing/blank/whitespace/valid requirement, invalid/missing/stale artifact, approval, upstream, disabled, missing producer, shared Stage และ QA schema ทดสอบ snapshot เดิมด้วย deepEqual และตรวจไม่กลายพันธุ์ |
| API | tests/orchestrator/readiness-api.test.ts:41–155 เรียก GET จริงใน process ด้วย SQLite และไฟล์ชั่วคราว ตรวจ 200, 403, 404, 409, no-store, approval, active run, overwrite, delete, failed และ completed |
| Ownership | route.ts:10–23 ตรวจ local host/origin และ getProject ส่วน project-runs.ts:60 ใช้ requirement path และ meta พร้อมตรวจ projectId ใน snapshot และ handoff เป็น local project isolation ไม่มี user identity แยกรายบัญชี |
| Payload | ไม่พบ PRIVATE_CONTENT ใน response fixture ส่ง ID, สถานะ, เหตุผล, action และ hash ไม่ส่ง raw requirement หรือ handoff ตรวจเฉพาะ fixture ไม่ใช่ security penetration test |
| Status | readiness-response.ts:6–36 แยก readinessStatus, executionStatus และ freshness ผล FAILED + READY และ COMPLETED + STALE ผ่าน fixture มีข้อจำกัดการอนุมาน completion ใน F2 |
| Follow Run | ไม่มี requirement หรือ invalid ทำให้ canStartRun false BA พร้อมและ SA รอได้ true ตรวจ helper สำหรับ loading, error, dirty และ active override รวม SSR ปุ่ม disabled ตอนโหลด |
| Active / Stop | AgentOffice.tsx:270–308 ใช้ viewRun เมื่อมี activeRun และ stopFollowing ล้าง local state โดยไม่สั่งยกเลิก server ส่วน requirement เปลี่ยนระหว่างรอบยังได้ runId เดิมใน fixture ไม่ได้ทดสอบคลิกจริงหรือ concurrent POST |
| Server validation | start-project-run.ts:142–190 ตรวจ active, scope, requirement, taskWarnings, revision, approved inputs และ reserveLaunch UI guard ไม่ทำหน้าที่แทน server transaction |
| Refresh | AgentOffice.tsx:83–119, 210–257, 371, 543, 681, 698 มี trigger จากการบันทึก, approval, run signature และ visibility ใช้ timer เดียว 700 ms สำหรับ run และ readiness ทุก 20 วินาทีเมื่อ visible มี AbortController และ project ID validation |
| Cross-project | ProjectWorkspace.tsx:41 ใช้ key ตาม project ID และ validReadiness ปฏิเสธ ID ผิด ทดสอบข้อมูลผิด project ผ่าน helper ยังไม่ทดสอบ browser race หรือสองโปรเจกต์พร้อมกัน |
| Compatibility | Regression เดิมผ่าน รวม BA→SA, reject approval, toggles, external artifact, reuse, QA-only และ context ไม่มีการทดสอบ Agent จริง |
| UI preservation | ตรวจ source ว่ายังใช้ Sidebar, TopBar, Dashboard, Agent cards, Team Status, Canvas, positions, edges, buttons, CSS และ responsive rules เดิม แต่ไม่มี baseline ยืนยัน visual hierarchy, typography, สี, spacing, padding, sizing หรือ responsive layout จากภาพจริงไม่ได้ |

การอ่าน API ซ้ำหลังเปลี่ยนข้อมูลยืนยันผลใหม่ได้ แต่การอัปเดตบน browser โดยไม่ reload ยังเป็นผลตรวจ source เท่านั้น การ refresh เมื่อ signature เปลี่ยนไม่ครอบคลุมทุกการแก้เนื้อหาโดยจำนวนไฟล์คงเดิม ต้องรอรอบ 20 วินาที

## F. Findings

ไม่พบ CRITICAL ที่ยืนยันได้จากขอบเขตทดสอบนี้

### F1 — HIGH · Phase 1–2 · กฎ approval ระหว่าง evaluator กับ execution ต่างกัน

**หลักฐาน** src/data/readiness.ts:234–236, src/lib/readiness-snapshot.ts:50–53 และ orchestrator/workflow-engine.ts:666, 721–745 Fixture เปิดเฉพาะ SA มี approved requirements.json พร้อม US-01 และ AC-01 ตรง revision เมื่อ approved=false ได้ APPROVAL_REQUIRED และ sa.canRun=false เมื่อเปลี่ยนเป็น true จึงพร้อม Engine เดิมยอมให้ SA ใช้ external artifact เมื่อ BA ปิด ตาม workflow-engine.test.ts:384 และ QA ยอมรับกรณี BA ไม่ถูกขอ

**ผลกระทบ** การเปิด SA จาก baseline ที่ใช้ได้อาจถูกปิดใน UI หรือเมื่อใช้ evaluator เป็น guard โดยตรง

**ข้อเสนอ** กำหนด approval policy ตามแหล่งหลักฐานและเส้นทาง Web/CLI ให้ชัด ทดสอบ fixture เดียวกันกับทั้ง evaluator และ admission ก่อนใช้เป็นข้อบังคับ

### F2 — HIGH · Phase 2 · Completion ราย Task อนุมานจาก Stage

**หลักฐาน** src/lib/readiness-snapshot.ts:58–83 กำหนด execution[id] จาก record.status ก่อนตรวจ handoff และใช้ record เดียวกับทุก Task ใน Stage ส่วน summarize:114–116 นับ completed จากค่านั้น Fixture ที่ระบุ analysis และ criteria completed แต่ไม่มี artifact ให้ system BLOCKED พร้อม missing requirements.json และ acceptance-criteria

**ผลกระทบ** ประวัติ Stage อาจถูกแสดงเป็น Task สำเร็จแม้ไม่มีหลักฐานเฉพาะ เช่น database, unit หรือ security ทำให้จำนวน completed สูงกว่าที่พิสูจน์ได้

**ข้อเสนอ** แยก stageExecution จาก task evidence และใช้สถานะไม่ทราบเมื่อพิสูจน์ราย Task ไม่ได้ ทดสอบผลบางส่วนและผลชื่อเดียวกัน

### F3 — HIGH · Phase 2 · Snapshot ไม่ครอบคลุม derived inputs ของ QA

**หลักฐาน** src/lib/readiness-snapshot.ts:83–91 รับ output ตาม template และ flag เฉพาะ rule.evidence ขณะที่ orchestrator/qa-tasks.ts:42–76 สร้าง testable-build, integrated-build, target-build, execution-results และ test-cases จากหลายแหล่ง ตัวอย่าง review-report.json ที่มี testableBuild=true ไม่ถูกแปลงเป็น testable-build โดย rule ของ review

**ผลกระทบ** QA อาจแสดง BLOCKED ทั้งที่ engine มี input พอ หรือไม่แสดงผลพร้อมใช้งานจาก build จริง

**ข้อเสนอ** ใช้ตัว resolve input เดียวกันสำหรับ snapshot และ execution พร้อมตรวจ build, version และ producer ทดสอบ QA planning, execution และ report จาก handoff ชุดเดียวกัน

### F4 — MEDIUM · Phase 1–2 · Stage barrier และ optional dependency ไม่ตรงกันทุกเส้นทาง

**หลักฐาน** src/data/readiness.ts:271–272 ตรวจ stageDependencies เฉพาะ active ส่วน orchestrator/workflow-engine.ts:278–302, 675–706 ตรวจ parent result และรอทั้ง Stage มีข้อยกเว้นตาม role และ taskWarnings

**ผลกระทบ** READY ราย Task อาจยังต้องรอ Stage หรือถูก engine ปฏิเสธ และสาเหตุที่ UI แสดงอาจไม่ตรง

**ข้อเสนอ** แยก task readiness จาก dispatch eligibility และจัดทำ parity fixtures สำหรับ disabled producer, optional stage และ active parent

### F5 — MEDIUM · Phase 2 · Snapshot และ UI มีช่องว่างระหว่างการอ่าน

**หลักฐาน** src/lib/readiness-snapshot.ts:193–212 ตรวจ state mtime, configVersion, team, requirement และ active ID แต่ไม่ได้อ่าน approval หรือ handoff ซ้ำก่อนคืนผล AgentOffice.tsx:83–105 และ 383–387 ใช้ผลล่าสุดระหว่าง background refresh และอาจอ้าง run index เดิมเมื่อ API ล้มเหลว

**ผลกระทบ** สถานะเก่าหรือ active ID ที่หมดอายุอาจค้างชั่วคราว ยังไม่มีการจำลอง race จริง

**ข้อเสนอ** ทดสอบด้วย deferred response และการแก้ไฟล์ระหว่างอ่าน ตรวจ revision ของแหล่งข้อมูลสำคัญก่อนใช้ผล และยืนยัน active ID ก่อนติดตาม

### F6 — MEDIUM · Phase 2 · หลักฐาน visual และ interaction ขาด

**หลักฐาน** package.json ไม่มี Playwright หรือ visual suite รายงาน Phase 2 ระบุไม่มี baseline ส่วน readiness-api.test.ts ตรวจ SSR ตอนโหลด

**ผลกระทบ** ยืนยัน UI preservation และพฤติกรรมปุ่มเมื่อกดจริงไม่ได้

**ข้อเสนอ** ขอภาพหรือ checkout ก่อน Phase 2 และทดสอบ viewport เดียวกัน รวม active run, stop, dirty state, project switching และ responsive

### F7 — LOW · Phase 1 · ความหมายของ error code

**หลักฐาน** src/data/dependency-registry.ts:92–100 ใช้ INVALID_TEAM สำหรับ duplicate-task และ readiness.ts จัด edge ที่ไม่ตรง template เป็น MISSING_DEPENDENCY

**ผลกระทบ** ข้อความแก้ไขอาจชี้ไปที่ทีมทั้งที่ปัญหาอยู่ใน template

**ข้อเสนอ** เพิ่มรายละเอียดของสาเหตุใน diagnostic และแยก configuration error จาก team error

## G. Test Results

| Command / วิธี | Passed | Failed | Skipped | หมายเหตุ |
|---|---:|---:|---:|---|
| npm.cmd run agent:test | 66 | 0 | 0 | 10 Readiness, 1 API integration รวม SSR, 55 regression |
| node_modules\.bin\tsc.cmd --noEmit --incremental false | 1 | 0 | 0 | exit 0 |
| npm.cmd run build | 1 | 0 | 0 | Next.js 15.5.29 exit 0 รวมขั้นตรวจของ Next |
| node --experimental-strip-types --no-warnings --input-type=module -e พร้อม in-memory fixtures | — | — | — | ตรวจ Kahn, scope, graph ผิดรูป, approval และ UI helper ตาม C/E/F ไม่มี test harness สำหรับนับรายกรณี |
| Standalone lint | — | — | 1 | ไม่มี script หรือ ESLint config ในโปรเจกต์ |
| Browser interaction และ visual regression | — | — | 2 | ไม่มี baseline และเครื่องมือทดสอบ browser ใน repo |

ไม่มีการใช้ Paid API หรือ Production Agent ไม่ได้ทดสอบ load, crash recovery, duplicate POST หรือการชนกันระหว่าง CLI กับ Web

## H. Phase 3 Recommendation

**CONDITIONAL GO** เปิดงาน Phase 3 เมื่อยืนยันเงื่อนไขต่อไปนี้แล้ว ระหว่างนี้ยังไม่ควรผูก evaluator เป็นตัวตัดสิน admission โดยตรง

1. ปิด F1–F3 ด้วย fixture ที่ใช้ input เดียวกันระหว่าง evaluator, Snapshot และ engine กำหนดความหมายของ completion และ approval ให้ชัด
2. กำหนด dispatch eligibility ตาม F4 และตรวจกรณี scope, disabled producer, stale result, failed retry และ shared stage
3. ตรวจ F5–F6 ด้วย browser test และ concurrent fixture เก็บ baseline ที่ตรวจสอบย้อนกลับได้

| หัวข้อ Phase 3 | Foundation | Prerequisite / Risk |
|---|---|---|
| Central Run Guard / server admission | evaluateReadiness และ startProjectRun | ใช้ policy ร่วมกัน ตรวจ snapshot ก่อนอนุญาต |
| Worker recheck / snapshot validation | requirement-input.json, revision, inputHash | ตรวจ revision, approval, artifact และ lease ก่อนเริ่มและก่อนเผยแพร่ผล |
| Transaction / duplicate prevention | start-project-run.ts:42–64 ใช้ BEGIN IMMEDIATE และ active launch ต่อ project | validation เกิดก่อน reserveLaunch ต้องทดสอบการเปลี่ยนข้อมูลระหว่างสองขั้น |
| Idempotency / concurrent request | active run คืน ID เดิม | ต้องมี request identity และการจัดการ retry หลังรอบจบ ทดสอบคำขอพร้อมกันและ recovery |
| Execution lock / CLI conflict | QA executionLock และ activeManualRunId | lock อยู่ใน process และตรวจ manual run จาก state ตามเวลา ต้องกำหนด ownership ของ workspace และ resource ข้าม process |
| Retry / resume | reusable handoff, hash, force และ retry ใน engine | ตรวจ input และสถานะก่อน resume ป้องกันผลเก่าทับผลใหม่ |

ข้อเสนอเหล่านี้เป็นผล Audit เท่านั้น ยังไม่ได้เริ่ม Phase 3
