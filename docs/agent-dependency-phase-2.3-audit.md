# Phase 2.3 — Final Architecture Re-Audit & Phase 3 Readiness

## A. Executive Summary

**Final Audit Status — PARTIAL · Phase 3 — NO-GO**

ตรวจครบตามลำดับจากรายงาน Phase 2.2 ถึง production build พบ 4 ข้อระดับ HIGH ที่กระทบการตัดสินใจเริ่มงานหรือ dispatch โดยตรง ชุดทดสอบเดิมผ่าน 72/72 แต่ fixture เพิ่มเติมแสดงว่า Web และ worker สามารถรับงานที่ readiness ปฏิเสธได้

| ระยะ | สถานะและหลักฐาน |
|---|---|
| Phase 1 | พบ registry และ evaluator ที่ใช้งานจริง รายงานแยกไม่อยู่ใน repository ใช้ผลย้อนหลังจาก Phase 2 และ post-audit ประกอบ |
| Phase 2 | PARTIAL เชื่อม API และ UI แล้ว มี 66 tests ตามรายงานเดิม |
| Phase 2.1 | PARTIAL เพิ่ม policy, completion evidence, QA resolver และ dispatch blockers รวม 69 tests |
| Phase 2.2 | PARTIAL มี implementation และรายงานพร้อมสำหรับ re-audit เพิ่ม snapshot recheck และ Chrome evidence รวม 72 tests |
| Phase 2.3 | PARTIAL ตรวจ source, fixtures, mock worker, Chrome และ run history แล้ว ยังมี blocker ด้าน policy และหลักฐาน production ไม่ครบ |

**สถาปัตยกรรมจริงเป็น Hybrid DAG** มีกราฟ Task และ Execution Unit ที่ตรวจได้ การ dispatch ใช้ stage order, dependencies, approval, QA queue และ lock ตาม workflow เดิม

**ขอบเขต Git** ตรวจ HEAD `615f19a` บน main เทียบ `3197681` ซึ่งเป็น baseline ก่อน Phase 2 ที่รายงานเดิมอ้างถึง สถานะเริ่มต้นสะอาด `git diff --check 3197681 HEAD` ผ่าน มี 41 ไฟล์ใน diff รวมรายงานและหลักฐาน ไม่มี commit แยก Phase 2.1 → 2.2 จึงใช้รายงานกับ source diff ยืนยันการเปลี่ยนแปลง ไม่มีการแก้ source, configuration, prompts, production data หรือ existing tests

เอกสารอ้างอิง [Design](agent-dependency-design.md) · [Phase 2](agent-dependency-phase-2-report.md) · [Post-Phase 2 audit](agent-dependency-phase-2-audit.md) · [Phase 2.1](agent-dependency-phase-2.1-report.md) · [Phase 2.2](agent-dependency-phase-2.2-report.md)

## B. Finding Resolution Matrix

P = PARTIALLY_RESOLVED, R = RESOLVED, N = NOT_VERIFIED ในระยะนั้น ค่าเดิมอ้างอิง post-Phase 2 audit และรายงาน 2.1/2.2 ผลสุดท้ายใช้การตรวจใหม่ ไม่มีหลักฐานยืนยันว่าข้อบกพร่องที่พบเพิ่งเกิดจากการเปลี่ยนแปลงใน Phase 2.2

| ID | เดิม → 2.1 → 2.2 → 2.3 | สาเหตุเดิมและสิ่งที่เปลี่ยน | หลักฐานปัจจุบัน / ข้อจำกัด | Severity / Blocker |
|---|---|---|---|---|
| F1 Approval | เปิด HIGH → P → P → **PARTIALLY_RESOLVED** | เดิมการปิด BA และรายการ external ใช้แทน approval ได้ 2.1 เพิ่ม policy ร่วม 2.2 ตรวจ baseline, hash, handoff และ decision | Web รับ `{}` แต่ readiness ปฏิเสธ ดู H1 [findBaBaseline](../src/lib/requirement-versions.ts#L49) | HIGH / Yes |
| F2 Completion | เปิด HIGH → R → R → **PARTIALLY_RESOLVED** | เดิมใช้ stage status กับทุก task 2.1 เพิ่ม evidence และ UNVERIFIED 2.2 ทดสอบจำนวนงานและ stale | จำนวนถูกในกรณีหลัก แต่ไฟล์ขาดยังนับตาม handoff และ worker ใช้ stage สำเร็จแทนหลักฐาน task ดู H3/M1 [evaluateReadiness](../src/data/readiness.ts#L214) | HIGH / Yes |
| F3 QA inputs | เปิด HIGH → P → P → **PARTIALLY_RESOLVED** | เดิม snapshot ขาด derived inputs 2.1 ใช้ resolver ร่วม 2.2 แยก build, environment และรักษา FAIL | 20/20 QA ผ่านใน fixture เดียวกัน ข้ามรอบส่ง cases ผิด build ดู H2 [resolveQaData](../orchestrator/qa-tasks.ts#L47) | HIGH / Yes |
| F4 Dispatch | เปิด MEDIUM → P → P → **PARTIALLY_RESOLVED** | เดิม task readiness กับ stage barrier ต่างกัน 2.1 เพิ่ม dispatchBlockers 2.2 เพิ่ม skipped/reuse checks | worker เริ่ม SA เมื่อ criteria ยัง UNVERIFIED ดู H3 [dependenciesMet](../orchestrator/workflow-engine.ts#L301) | HIGH / Yes |
| F5 Snapshot / race | เปิด MEDIUM → N → P → **PARTIALLY_RESOLVED** | เดิมอ่านหลักฐานรอบเดียว 2.2 เพิ่ม re-read, retry, abort และ active ID check | mutation fixtures และ Chrome ผ่านตามขอบเขต ยังขาดทุก interleaving และการยืนยันหลัง admission [readinessSnapshot](../src/lib/readiness-snapshot.ts#L223) | MEDIUM / No |
| F6 UI | เปิด MEDIUM → N → P → **PARTIALLY_RESOLVED** | เดิมขาด browser และภาพเก่า 2.2 ใช้ Chrome กับ Git baseline | ทดสอบเพิ่มสำเร็จ ยังขาดทุก viewport และทุก modal ดู G | LOW / No |
| F7 Error mapping | เปิด LOW → N → P → **PARTIALLY_RESOLVED** | เดิมใช้ error code กว้าง 2.2 เพิ่ม detail, rejection, dispatch reasons และ 409 | invalid team และ unknown dependency ถูกระบุใน Readiness แต่ POST รับได้ ดู H4 [summarize](../src/lib/readiness-snapshot.ts#L179) | HIGH / Yes |

### F2 — Completion evidence รายงานผลตาม registry จริง

[Registry](../src/data/dependency-registry.ts#L12) และ [snapshot](../src/lib/readiness-snapshot.ts#L77) แยก `stageExecutionStatus`, `executionStatus`, `completionEvidence` และ `completedTaskCount` ออกจากกัน เมื่อ stage เสร็จแต่ขาดหลักฐาน task สถานะ task เป็น null พร้อม UNVERIFIED และไม่นับเป็น COMPLETED

| Stage | หลักฐานราย task | ผล mock เต็มระบบ |
|---|---|---|
| BA | analysis → requirements.json, criteria → acceptance-criteria | 2/2 เมื่อครบ, 1/2 เมื่อขาด AC, 0/2 เมื่อข้อมูลไม่ถูกต้อง |
| SA | system → architecture + implementation plan, contract → OpenAPI, database → database-design | 2/3 ขาด database |
| UX/UI | flow → user-flow, design → interface-specs | 2/2 |
| Backend | api-ready, database-implementation, backend-unit | 1/3 |
| Frontend | ui-ready, integrated-components, frontend-unit | 2/3 |
| Reviewer | review-report.json, security-review | 1/2 |
| DevOps | environment.json, ci-config.json | 1/2 |
| Tester | QA payload ตาม task, revision, category, build และ verdict | 20/20 |

ทดสอบเปลี่ยน agent, project, task, run และ revision ของ BA ทีละค่า ได้ 0 completed และปิด system ทั้ง 5 กรณี มี fixture ตรวจ failed, stale และ missing handoff ด้วย ระบบอ่านประวัติเก่าโดยไม่เปลี่ยนผล stage ย้อนหลัง ข้อจำกัดคือผลจาก handoff เพียงอย่างเดียวและการตรวจหลักฐานของ worker ดู H3/M1

## C. Policy Parity Matrix

ทดสอบด้วยโฟลเดอร์ชั่วคราวและ SQLite แยก เรียก GET readiness และ POST runs ผ่าน route จริง ดักเฉพาะการ spawn CLI แล้วส่ง snapshot ที่ Web เขียนให้ `runWorkflow` พร้อม mock runner รหัส 202 คือรับเปิดรอบ ส่วนการเริ่ม unit ยืนยันจาก runner trace แยกกัน

### F1 — Approval

| Fixture / ผลที่คาด | Snapshot / Readiness | Web POST | Engine / CLI |
|---|---|---|---|
| BA เปิด ไม่มี approval → เริ่ม BA ได้ รอ gate สำหรับ SA | BA READY, SA BLOCKED | initial workflow ตามทีม | mock reject หยุด planning, CI auto-approve ผ่าน gate เดิม |
| BA ปิด มี approved baseline ตรง revision → SA ได้ | true | 202 | SA completed |
| ไม่มี approval stage แม้มีไฟล์ approve → block | false | 409 | ไม่ dispatch |
| Pending, reject, invalid decision → block | false ทั้งสาม | 409 ทั้งสาม | ไม่ dispatch |
| มีไฟล์ `{}` ควร block | false, APPROVAL_REQUIRED | **202** | **SA completed** |
| ไม่มีไฟล์แต่มี 01-approval completed และหลักฐานครบ | true | 202 | SA completed ตาม fallback เดิม |
| Revision/content เปลี่ยน, requirement hash ผิด, artifact ผิด, legacy ขาด snapshot → block | false | 409 | ไม่ dispatch |
| External CLI ไม่มี approval, reject, revision/hash ผิด → block | evaluator false สำหรับชุดที่เทียบ | คนละช่องทาง | mock SA blocked |
| External CLI ถูกต้อง → allow | evaluator true | คนละช่องทาง | mock SA completed |
| QA-only approved inputs ตรง revision → ใช้ตาม scope | resolver รองรับ | ตรวจ version | mock QA-only ผ่าน แต่มีข้อจำกัด H2 |

[Approval policy](../src/data/execution-policy.ts#L35) · [Web](../src/lib/start-project-run.ts#L173) · [Engine](../orchestrator/workflow-engine.ts#L263) · [CLI external tests](../tests/orchestrator/workflow-engine.test.ts#L386) · [Web approval endpoint](../src/app/api/run/%5BrunId%5D/approval/route.ts#L42)

CLI external ใช้ SHA-256 ของ JSON.stringify ของข้อความต้นฉบับทั้ง requirement และ artifact ตาม contract เดิม Web ตรวจ hash ของ requirement และเทียบเนื้อหาไฟล์ BA กับ handoff โดยตรง ทีมและ QA approved inputs อยู่ใน trust boundary ของผู้แก้ configuration ค่า hash ตรวจความตรงกันของข้อมูล ส่วนการยืนยันตัวผู้อนุมัติและลายเซ็นยังไม่มีหลักฐาน ระบบ Web บันทึก decision และเวลาเมื่อรอบกำลังรออนุมัติด้วยการเขียนแบบ wx

### F3 — QA resolver และ build identity

| ชุดข้อมูล | Expected | Actual |
|---|---|---|
| 20 QA tasks พร้อม identity, build b1, environment test | ทุกงานมีหลักฐานและ report ไม่เรียกโมเดล | 20/20 ผ่าน validQaArtifact, snapshot นับ 20, execution-results 12 รายการ, report completed |
| Single build / target ชัดเจน | ใช้เฉพาะ build ที่ตรง | VERIFIED เมื่อมีหลักฐานตรงตาม fixture |
| หลาย build / environment ไม่มี target | แยกผลและ block เมื่อกำกวม | AMBIGUOUS ตัด build inputs, cases และ results |
| Explicit b2 มี b1 และ b2 | เลือก b2 | resolver ตัด b1 สำหรับ handoff ที่ส่งตรง |
| Wrong producer, project, revision, artifact version, stale target | ตัดข้อมูลผิด | ผ่าน fixtures ของ resolver ระบุ run identity และ payload |
| FAIL และ command evidence | รักษา FAIL, ไม่ promote เป็น PASS | ผ่าน tests และตรวจ command evidence ก่อนบันทึก |
| QA-only target, URL, environment ครบ | ใช้ configured target ตาม policy | CONFIGURED แยกจาก VERIFIED |
| Legacy build flag ไม่มี target | ต้องระบุนโยบายการยอมรับ | `{"testableBuild":true}` ผ่าน fallback แม้ตั้ง b2 ดู M2 |
| ข้ามรอบจาก b1 ไป b2 | block หรือตรวจ cases ใหม่ | **Web 202 และ api-test รับ cases เก่าพร้อม b2** |

[QA validation](../orchestrator/qa-tasks.ts#L22) · [qaInputs](../orchestrator/qa-tasks.ts#L165) · [QA tests](../tests/orchestrator/qa-tasks.test.ts#L152) · [QA-only mock](../tests/orchestrator/qa-tasks.test.ts#L231)

Derived inputs ที่ตรวจ ได้แก่ testable-build, integrated-build, target-build, execution-results และ test-cases ตัว resolver ใช้ข้อมูลจาก handoff รวมกับ prior และ approved inputs โดยตรวจความสมบูรณ์ของ handoff ที่มี identity แยกจากข้อมูล prior ซึ่งเป็นต้นเหตุของ H2 นโยบายยอมรับ configured target สำหรับ QA-only คงเดิม ประเด็นที่ต้องตัดสินคือ legacy build flag ที่ไม่มี identity

### F4 — Dispatch

| กรณี | Readiness / Snapshot | Engine |
|---|---|---|
| Task ready แต่ parent running / failed | unit ถูก block พร้อมชื่อ parent | stageBarrier และ promise ของ parent |
| Parent completed พร้อม evidence | unit พร้อม | mock dispatch สำเร็จ |
| Disabled producer | ต้องมี substitute ที่ policy ยอมรับ | ตรวจ external BA, taskWarnings และ optional stage ตาม scope |
| Parent skipped | ต้องมี reusable evidence ตรง revision | impact skip มีข้อยกเว้นตาม role และ previous artifacts |
| BA stage completed, AC ขาด | criteria UNVERIFIED, SA blocked | **SA ถูกเรียก** |
| QA planning เต็ม / QA execution active | planningLimit / executionLock | mock peak 3 planning, 1 execution/completion |
| Retry และ reuse | แยกสถานะและ freshness | retry ภายใน stage และ reuse ตาม hash/ไฟล์ มีข้อยกเว้น QA, review, test และ regression |

COMPLETED คือผล stage หรือ task ที่มีหลักฐานตามระดับ SKIPPED คือข้ามงาน REUSED เป็นที่มาของผลที่ engine บันทึกเป็น completed พร้อม summary UNVERIFIED คือขาดหลักฐานราย task STALE คือความสดของข้อมูลผิด revision หรือเนื้อหาไม่ตรง การทดสอบ optional stage, impact skip และ retry ผ่านบางกรณี ยังไม่ยืนยัน parity ทุก combination [Readiness tests](../tests/orchestrator/readiness.test.ts#L222) · [Engine](../orchestrator/workflow-engine.ts#L301)

## D. Actual DAG Architecture

สร้างกราฟจาก `TASKS` และ `dependencyRegistry.units` ด้วย [graph.mjs](phase-2.3-evidence/graph.mjs) ตรวจ `validateGraph` และ Kahn topological sort แยกกัน ใช้ลูกศรจาก prerequisite ไป downstream

| Graph | Phase 2.1/2.2 | ปัจจุบัน | Kahn | Cycle / registry issues |
|---|---:|---:|---:|---:|
| Task | 37 / 53 | 37 / 53 | 37/37 | 0 / 0 |
| Execution Unit | 27 / 39 | 27 / 39 | 27/27 | 0 / 0 |

Task roots คือ analysis, analytics-test, regression ส่วน Unit roots คือ ba, analytics-test, regression ไม่มี isolated node ทั้งสองระดับ Task leaves คือ review, security, ci, requirement-review, test-plan, automation-test-prep, test-report ส่วน Unit leaves คือ review, devops, requirement-review, test-plan, automation-test-prep, test-report

รวม 17 งานปกติเป็น 7 shared stages และคง 20 QA units แยกกัน ตัด internal edges 12 เส้นและรวม edge ซ้ำ 2 เส้น ตรวจ stage dependencies จาก STAGES ร่วมด้วย ไม่พบ duplicate ID, self-edge, unknown parent หรือ missing producer ใน registry ปัจจุบัน Negative fixtures ตรวจ duplicate, unknown, missing dependency, invalid stage, self-cycle และ cycle หลัง collapse ผ่าน [Registry](../src/data/dependency-registry.ts#L92) · [Negative tests](../tests/orchestrator/readiness.test.ts#L298)

กราฟนี้แสดงโครงสร้างเต็มก่อน scope การเปิดทีมและงาน optional, QA mode, substitute, impact และ approval มีผลต่อ dispatch จริง Root ที่ไม่มี parent ยังต้องผ่าน input และ policy

### Task DAG

```mermaid
flowchart LR
  n0["analysis"]
  n1["criteria"]
  n2["system"]
  n3["contract"]
  n4["database"]
  n5["flow"]
  n6["design"]
  n7["api"]
  n8["db"]
  n9["backend-unit"]
  n10["ui"]
  n11["integration"]
  n12["frontend-unit"]
  n13["review"]
  n14["security"]
  n15["environment"]
  n16["ci"]
  n17["requirement-review"]
  n18["test-plan"]
  n19["functional-test-cases"]
  n20["api-test-cases"]
  n21["ui-test-cases"]
  n22["integration-test-cases"]
  n23["e2e-test-cases"]
  n24["automation-test-prep"]
  n25["functional-test"]
  n26["api-test"]
  n27["ui-test"]
  n28["integration-test"]
  n29["e2e-test"]
  n30["accessibility-test"]
  n31["visual-regression-test"]
  n32["performance-test"]
  n33["analytics-test"]
  n34["retest"]
  n35["regression"]
  n36["test-report"]
  n0 --> n1
  n1 --> n2
  n2 --> n3
  n2 --> n4
  n1 --> n5
  n5 --> n6
  n3 --> n7
  n4 --> n8
  n7 --> n9
  n8 --> n9
  n6 --> n10
  n10 --> n11
  n3 --> n11
  n10 --> n12
  n11 --> n12
  n9 --> n13
  n12 --> n13
  n9 --> n14
  n12 --> n14
  n2 --> n15
  n15 --> n16
  n1 --> n17
  n1 --> n18
  n1 --> n19
  n3 --> n20
  n6 --> n21
  n3 --> n22
  n5 --> n23
  n6 --> n23
  n19 --> n24
  n19 --> n25
  n20 --> n26
  n7 --> n26
  n21 --> n27
  n10 --> n27
  n22 --> n28
  n23 --> n29
  n10 --> n30
  n10 --> n31
  n1 --> n32
  n26 --> n34
  n27 --> n34
  n26 --> n36
  n27 --> n36
  n28 --> n36
  n30 --> n36
  n31 --> n36
  n32 --> n36
  n33 --> n36
  n35 --> n36
  n34 --> n36
  n29 --> n36
  n25 --> n36
```

### Unit DAG

```mermaid
flowchart LR
  n0["ba"]
  n1["sa"]
  n2["ux-ui"]
  n3["backend"]
  n4["frontend"]
  n5["review"]
  n6["devops"]
  n7["requirement-review"]
  n8["test-plan"]
  n9["functional-test-cases"]
  n10["api-test-cases"]
  n11["ui-test-cases"]
  n12["integration-test-cases"]
  n13["e2e-test-cases"]
  n14["automation-test-prep"]
  n15["functional-test"]
  n16["api-test"]
  n17["ui-test"]
  n18["integration-test"]
  n19["e2e-test"]
  n20["accessibility-test"]
  n21["visual-regression-test"]
  n22["performance-test"]
  n23["analytics-test"]
  n24["retest"]
  n25["regression"]
  n26["test-report"]
  n0 --> n1
  n0 --> n2
  n1 --> n3
  n2 --> n4
  n1 --> n4
  n3 --> n5
  n4 --> n5
  n1 --> n6
  n0 --> n7
  n0 --> n8
  n0 --> n9
  n1 --> n10
  n2 --> n11
  n1 --> n12
  n2 --> n13
  n9 --> n14
  n9 --> n15
  n10 --> n16
  n3 --> n16
  n11 --> n17
  n4 --> n17
  n12 --> n18
  n13 --> n19
  n4 --> n20
  n4 --> n21
  n0 --> n22
  n16 --> n24
  n17 --> n24
  n16 --> n26
  n17 --> n26
  n18 --> n26
  n20 --> n26
  n21 --> n26
  n22 --> n26
  n23 --> n26
  n25 --> n26
  n24 --> n26
  n19 --> n26
  n15 --> n26
```


### การจำแนกสถาปัตยกรรม

| ชั้น | ผลตรวจ |
|---|---|
| Design | Task สำหรับประเมิน readiness, stage สำหรับเรียก agent, QA แยกตาม task |
| Registry | DAG สองระดับจาก task template และ stage constraints |
| Readiness | Pure evaluator ตรวจ input, evidence, dependency, approval และ unit blockers |
| Dispatch policy | stageBarrier, optional/substitute, QA limit และ execution lock |
| Execution | ลำดับ STAGES เดิม ใช้ promise ตาม stage และ QA task ที่เลือก |
| Scheduler | Hybrid DAG มี dependency-based parallelism บางส่วน ยังไม่มี dynamic scheduler ที่เลือกทุกงานจาก READY set |

[Workflow stages](../orchestrator/workflow-engine.ts#L72) · [Dispatch](../orchestrator/workflow-engine.ts#L678) · [Readiness](../src/data/readiness.ts#L283)

## E. Parallel Execution Matrix

ผลจาก mock trace มี 26 runner invocations สำหรับ 7 shared stages และ 19 QA tasks ที่เรียก runner ส่วน test-report และ sign-off ทำโดยโค้ด รวมครบ 37 tasks ตาม scope มีการตรวจ handoff schema ก่อนคืน mock ผลนี้วัดการ dispatch จริงของ engine ภายใต้ fixture

| Unit | Dependencies / artifacts / approval | Readiness และ dispatch | Parallel / limit / lock | ผลและข้อจำกัด |
|---|---|---|---|---|
| BA | requirement.md | เริ่มเมื่อ input พร้อม | shared stage เดียว | 1 call สำหรับ 2 tasks |
| SA + UX/UI | BA, requirements, approval | รอ BA และ gate | planning พร้อมกันได้ | mock overlap 2 งาน ยืนยันการแยก role |
| QA planning | criteria, contract หรือ design ตาม task | requirement-review ทำได้ก่อน gate งานอื่นรอ approval | queue ≤3 | peak 3, แยก workspace ต่อ attempt |
| Backend + Frontend | SA, plan, architecture, API เมื่อจำเป็น, frontend รอ UX/UI | รอ parent ที่เลือก | development พร้อมกันได้ | overlap ใน full mock |
| QA cases ระหว่าง development | contract / design / AC | รอ planning inputs; งานที่ต้องใช้ build รอ development และ review ที่เกี่ยวข้อง | ใช้ planning queue | integration-test-cases ซ้อน backend และ frontend |
| Review | backend + frontend ตาม scope | รอ stage ที่เลือกและตรวจ testableBuild ในผล | shared stage เดียว | review ซ้อน api-test ได้เมื่อ api-ready พร้อม เพราะ input นี้ไม่อยู่ใน buildInputs |
| QA execution | cases, build หรือข้อกำหนดเฉพาะ task | รอ dependencies และ input ตาม QA registry | executionLock จำกัด 1 | peak 1 ระหว่าง execution/completion |
| Regression / retest | scope, target หรือ bug evidence | completion รอ QA ก่อนหน้า | lock เดียวกัน | mock completed ทั้งคู่ |
| Test report | execution-results, coverage และ QA ก่อนหน้า | aggregate และตรวจ verdict | deterministic, 0 runner calls | sign-off ต้อง PASS และทุกงานที่เลือก completed |

[Workflow engine](../orchestrator/workflow-engine.ts#L689) · [QA registry](../src/data/qa.ts#L22) · [Mock trace](phase-2.3-evidence/verification.txt) การตรวจ retry และ optional stage ใช้ existing regression ประกอบ ข้อจำกัดสำคัญคือ parent stage สำเร็จได้แม้ task evidence บางรายการขาด และ QA wait list อ้างอิง promise ที่ลงทะเบียนไว้ขณะ dispatch

## F. Snapshot & Race Condition Results

**Snapshot service** เก็บ raw evidence ที่อ่านจริงไว้ใน Map แล้วอ่านซ้ำ เทียบ project, team, workflow ทั้งชุด, requirement, revision, run list, active ID และ state ก่อนตอบ ตรวจ hash ของ requirement กับ metadata เมื่อมี และใช้ identity ของ handoff/QA สำหรับ build และ revision [readiness-snapshot.ts](../src/lib/readiness-snapshot.ts#L223)

| ตรวจสอบ | ผล |
|---|---|
| Requirement, approval, handoff, artifact, team, workflow, active state และ project deletion ระหว่างอ่าน | existing fixture ผ่าน 8 กลุ่ม เปลี่ยน approval ระหว่างอ่านซ้ำได้ Snapshot changed |
| File content เปลี่ยนโดยจำนวนไฟล์เท่าเดิม | Chrome refresh แล้ว criteria แสดง UNVERIFIED ใน tooltip และ node blocked |
| Bounded retry | GET ลองซ้ำ 1 ครั้งเมื่อ Snapshot changed หากยังเปลี่ยนคืน 409 พร้อม SNAPSHOT_CHANGED และคำแนะนำ ส่วน project ที่หายก่อนเริ่มอ่านคืน 404 |
| Deferred / stale response | Chrome หน่วง response เดิม ลบ requirement แล้ว refresh ผลล่าสุดยัง block หลังปล่อย response เก่า |
| Project switching | แยก AgentOffice ด้วย key ของ project และตรวจ projectId ใน response สลับสองโปรเจกต์แล้วสถานะตรง |
| Active ID / error | ยืนยัน run ก่อน Follow ติดตามได้เมื่อ readiness ล้มเหลวแต่มี active run ยืนยันได้ Stop Following ทำงาน ID หมดอายุไม่สร้างรอบใหม่ |
| Request cancellation | AbortController, signal check, cleanup และ timer ถูกยกเลิกเมื่อเปลี่ยน effect มี guard สำหรับ refresh ซ้อน |
| Refresh / polling | 700 ms สำหรับ run, 20 วินาทีเมื่อ idle/visible และ refresh เมื่อ visibility เปลี่ยนหรือ signature เปลี่ยน เงื่อนไข signature ใช้จำนวน outputs จึงต้องอาศัยรอบ refresh สำหรับการแก้ไฟล์ที่จำนวนเท่าเดิม |

[Mutation fixtures](../tests/orchestrator/readiness-api.test.ts#L134) · [GET route](../src/app/api/projects/%5Bid%5D/readiness/route.ts#L10) · [AgentOffice](../src/components/AgentOffice.tsx#L87) · [Polling](../src/components/AgentOffice.tsx#L216)

`snapshotId` hash ครอบคลุม response, requirement hash และ snapshot artifacts ยังไม่มีการผูก POST กับ snapshotId การอ่านซ้ำมีขอบเขตและไม่รับประกัน atomic admission การทดสอบสอง POST พร้อมกันใน process เดียวได้ 202 และ 200 กับ Run ID เดียว ยังไม่ยืนยัน cross-process, CLI/Web conflict, rapid configuration, unmount ระหว่าง fetch ทุกชนิด หรือการเปลี่ยน active ID แบบต่อเนื่อง

**ข้อสังเกต** GET ใช้ `versionedRequirement` ซึ่งบันทึก revision เมื่อเนื้อหาเปลี่ยน การทดสอบทั้งหมดที่เรียกบริการนี้ใช้ SQLite ชั่วคราว การอ่านประวัติจริงใช้ filesystem read-only เท่านั้น [requirement-versions.ts](../src/lib/requirement-versions.ts#L127)

## G. UI/UX Verification

ใช้ Chrome headless กับ production build ในพื้นที่แยก localhost และ Playwright ที่มีอยู่แล้ว ใช้ project ชั่วคราว 2 รายการ จำกัด network ใน browser ให้เฉพาะ server ทดสอบ และดัก POST runs ทั้งหมด

| Interaction | ผล Chrome |
|---|---|
| Missing, empty, valid, overwrite, delete | ปุ่มถูกปิดเมื่อขาดหรือว่าง เปิดเมื่อ valid กลับมาปิดหลังลบ |
| BA READY, SA BLOCKED, dispatch reason | BA เปิดให้เริ่มได้แม้ downstream ถูก block พบข้อความรอ parent ใน tooltip |
| Team และ workflow | ปิด/เปิด BA, Auto Layout ใน fixture, dirty state และ Save Workflow อัปเดตปุ่มถูกต้อง |
| Loading, 409, network failure | ป้องกันการเริ่มงานเมื่อไม่มี active run แสดง Snapshot changed · Refresh Readiness และกลับมาพร้อมเมื่อกู้สำเร็จ |
| Follow, Stop, expired ID | ติดตาม active run, หยุดและตรวจ ID หมดอายุได้ ไม่มี POST เริ่มรอบใหม่ |
| Approval และ artifact update | เปลี่ยนไฟล์ approval ใน fixture แล้ว refresh ทำให้ SA READY เปลี่ยนข้อมูล artifact แล้ว tooltip แสดง unverified |
| Responsive | desktop 1440×960 และ mobile 390×844 วัด clientWidth/scrollWidth ได้ 390/390 |

[Browser output](phase-2.3-evidence/browser-results.txt) · [Browser harness](phase-2.3-evidence/ui.cjs) · [Mobile](phase-2.3-evidence/mobile.png) · [Artifact update](phase-2.3-evidence/artifact-check.png) ภาพ artifact ตัดแผงขวาที่มี local path ออก

**Visual regression** ตรวจภาพและ JSON คู่เดิมจาก Phase 2.2 ที่ render จาก Git baseline 3197681 และ source หลัง Phase 2.2 โดยใช้ viewport และ theme เดียวกัน เปรียบเทียบ bounding rectangles ตามลำดับและ RGB pixel ด้วย sharp

| คู่ภาพ | Geometry | Pixel ที่ต่างจาก 1,382,400 |
|---|---|---:|
| [Office ก่อน](phase-2.2-evidence/3651-office.png) / [หลัง](phase-2.2-evidence/3652-office.png) | 108/108 ตรงกัน มีพื้นที่จริง 17 รายการ | 62,628 |
| [Canvas ก่อน](phase-2.2-evidence/3651-canvas.png) / [หลัง](phase-2.2-evidence/3652-canvas.png) | 99/99 ตรงกัน มีพื้นที่จริง 75 รายการ รวม 37 nodes | 65,690 |

ตรวจ sidebar, navigation, header, dashboard, agent rows/cards, team status, office, canvas, node/edge, buttons และ panels จากภาพและ diff ไม่พบการเปลี่ยน CSS, design tokens, agent definitions หรือ model configuration ใน diff นี้ ภาพแสดงความต่างของ status, edge colors, disabled state, clock และรายการ Requirement History ซึ่งมีข้อมูลต่างกัน จึงใช้ pixel count เป็นหลักฐานความต่างของภาพเท่านั้น ยังไม่พบ unauthorized redesign ในส่วนที่ตรวจ

[Team modal](phase-2.2-evidence/team.png) · [Ready](phase-2.2-evidence/ready.png) · [Active](phase-2.2-evidence/active.png) · [Mobile เดิม](phase-2.2-evidence/mobile-final.png)

**NOT_VERIFIED** ภาพจากเครื่องผู้ใช้ก่อน Phase 2, ทุก breakpoint, modal และ icon, typography/spacing แบบ pixel-perfect, การคลิกเริ่มงานใหม่จาก Chrome ไปถึง worker, การกด Approve จริง, network disconnect ระหว่างทุก request และทุก timing ของการเปลี่ยนโปรเจกต์ การทดสอบ visibility ใช้การส่ง event และการทดสอบ approval ใช้ fixture file update

### F7 — Error code และข้อความ

| กรณี | หลักฐานและผล |
|---|---|
| Invalid team / workflow | INVALID_TEAM กับ Open Team Configuration, INVALID_WORKFLOW กับ Review Workflow Configuration ผ่าน GET แต่ Web start มี H4 |
| Duplicate, unknown, missing dependency / producer, cycle, invalid stage | Registry มี DUPLICATE_TASK_ID, UNKNOWN_TASK_ID, MISSING_DEPENDENCY, MISSING_PRODUCER, CIRCULAR_DEPENDENCY, INVALID_STAGE_CONFIGURATION พร้อม path |
| Missing / invalid requirement | MISSING_INPUT หรือ INVALID_REQUIREMENT แนะนำ Add Requirement |
| Missing / invalid / stale artifact | MISSING_ARTIFACT, INVALID_ARTIFACT, STALE_ARTIFACT พร้อมชื่อ input และคำแนะนำ มีกรณี stale ซ้อน invalid ดู L1 |
| Approval | APPROVAL_REQUIRED หรือ APPROVAL_REJECTED แนะนำ View Approval |
| Snapshot | 409 SNAPSHOT_CHANGED พร้อม Refresh Readiness, fallback READINESS_FAILED |
| Dispatch | STAGE_BARRIER, EXECUTION_LOCK, QA_PLANNING_LIMIT, ACTIVE_EXECUTION แสดงเหตุผลใน unit และ tooltip |

[Error mapping](../src/lib/readiness-snapshot.ts#L179) · [Readiness response](../src/data/readiness-response.ts#L41) · [WorkflowCanvas](../src/components/WorkflowCanvas.tsx#L142) API ยังมี field error เดิมและเพิ่ม code, suggestedAction ส่วนคำแนะนำระดับ task และระดับโปรเจกต์อาจต่างกัน

## H. Token Efficiency

**Runtime LLM calls สำหรับการตรวจ Phase 2.3 = 0** Dependency validation, DAG, readiness, approval, artifact validation, QA resolver, dispatch checks, snapshot และ error mapping ทำด้วย TypeScript และการอ่านข้อมูล local เท่านั้น จุดเรียก agent อยู่ที่ [workflow-engine.ts](../orchestrator/workflow-engine.ts#L550) ภายหลังการเลือกงาน Mock runner และข้อมูล usage ใน fixtures ใช้ตรวจ flow เท่านั้น

- Shared stage ทำงานครั้งเดียวต่อ stage ใน full fixture ส่วน QA report ใช้ `aggregateQa` และไม่มี runner call การทดสอบไม่พบ invocation เพิ่มจาก readiness
- `buildContext` ทำก่อน reuse check จึงมีโอกาสประกอบ context ซ้ำเมื่อ cache hit การเก็บไฟล์ซ้ำใน snapshot มีเหตุผลด้าน consistency และ Map ลดการอ่านไฟล์เดียวกันระหว่างการรวบรวม ตรวจซ้ำอีกหนึ่งรอบก่อนคืนค่า
- Browser run สุดท้ายมี 23 readiness requests รวม refresh ที่ตั้งใจสร้างและ 0 POST runs ยังไม่มีการวัดโหลดระยะยาวหรือ duplicate API calls ภายใต้ production traffic
- ประวัติจริงมี BA retry และ context ที่ส่งข้อมูลเก่าซ้ำตาม audit ก่อนหน้า ประเด็นนี้อยู่ในงาน optimization ภายหลัง ไม่มีการประเมินเปอร์เซ็นต์ token savings หรือรวม development token usage เข้ากับ runtime

## I. Regression Results

ใช้ Node v26.13.0, Next.js 15.5.29 บน Windows สำเนา Git archive ของ HEAD แยกจาก workspace จริง ใช้ dependencies เดิม ไม่มีการเพิ่ม package หรือแก้ test เพื่อให้ผ่าน

| Command / หลักฐาน | ผล |
|---|---|
| `npm run agent:test` | 72 total, 72 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo |
| `node_modules\.bin\tsc.cmd --noEmit --incremental false` | exit 0 |
| `npm run build` | exit 0, compile, lint/type stage, static pages 4/4 และ build traces สำเร็จ |
| Standalone lint | ไม่มี script รองรับ ไม่ยืนยันผล ESLint แยก |
| `node --experimental-strip-types --no-warnings graph.mjs` | 2 DAG ผ่าน |
| `node --experimental-strip-types --no-warnings verification.mjs` | exit 0 บันทึกผล true/false และ trace สำหรับ audit รวมกรณี policy mismatch |
| `node ui.cjs` | Chrome รอบสุดท้าย exit 0 หลักฐานใน G |

[Regression summary](phase-2.3-evidence/regression-summary.txt) · [Audit script](phase-2.3-evidence/verification.mjs) · [Observed results](phase-2.3-evidence/verification.txt)

จำนวน 66 → 69 → 72 มาจากการเพิ่ม 3 tests ใน Phase 2.1 และอีก 3 ใน 2.2 ปัจจุบันยัง 72 กราฟไม่เปลี่ยน Audit probes เป็นการตรวจเพิ่มนอก suite และไม่รวมในยอด 72 ข้อทดสอบ real probe ใน runner.test.ts คืนค่าทันทีเมื่อไม่มีไฟล์ probe ในพื้นที่แยก จึงไม่ถือเป็นการยืนยัน provider จริง [runner.test.ts](../tests/orchestrator/runner.test.ts#L84)

การรันซ้ำให้ใช้ Git archive ของ source ในโฟลเดอร์ชื่อขึ้นต้นด้วย `.audit23-` ที่เข้าถึง node_modules เดิมได้ คัดลอก audit scripts ไปที่ root ของสำเนา ตั้ง AGENT_DB_PATH, AGENT_RUNS_DIR และ AGENT_OFFICE_ROOT ให้ชี้ไปยังพื้นที่แยก ปิด provider credentials และใช้ AGENT_CODEX_PATH ที่ไม่มี executable สำหรับ browser ใช้ production build ที่สำเร็จแล้วและ Playwright/Chrome ตามตำแหน่งใน harness

## J. Remaining Findings

**CRITICAL 0 · HIGH 4 · MEDIUM 3 · LOW 1** นับตามปัญหาที่พิสูจน์ได้ ไม่รวม feature ของ Phase 3–5 ที่ยังอยู่ในแผน

### HIGH — Phase 3 blockers

**H1 · F1 — Approval file ผิดรูปแบบผ่าน Web**  
[findBaBaseline](../src/lib/requirement-versions.ts#L49) อ่าน `JSON.parse(raw)?.decision` แล้วใช้ undefined เป็น fallback เดียวกับ ENOENT บรรทัด 99–102 ยอมรับเมื่อมี stage approval ขณะที่ [runEvidence](../src/lib/readiness-snapshot.ts#L68) จัดเป็น invalid เมื่อไฟล์มีอยู่แต่ไม่มี decision ที่ถูกต้อง Fixture ปิด BA และเปิด SA มี baseline ตรงครบ แต่ใช้ `{}` ได้ readiness false, POST 202 และ SA completed คาดหวัง block ที่ทุกช่องทาง ผลกระทบคือใช้ approval ที่ยืนยันไม่ได้ แก้ใน Phase 2.3 follow-up โดยแยก absent จาก malformed และใช้ตัวแปล decision ร่วมกัน คง fallback สำหรับ stage ที่ผ่าน policy เดิม

**H2 · F3 — QA cases จาก build เก่าหลุดเข้า execution**  
[findBaBaseline](../src/lib/requirement-versions.ts#L83) เก็บเฉพาะ payload.data ของ planning artifacts โดยตัด targetBuild, environment และ identity [resolveQaData](../orchestrator/qa-tasks.ts#L47) รับ prior เป็นข้อมูลเริ่มต้น และ [qaInputs](../orchestrator/qa-tasks.ts#L165) ตรวจว่าข้อมูลมีอยู่ Fixture ที่ valid สำหรับ b1 แต่ invalid สำหรับ b2 ได้ readiness false, Web 202 และ api-test receive ทั้ง old-build cases และ target b2 หยุด mock ก่อน test execution คาดหวัง block หรือใช้ cases ที่ตรวจแล้วสำหรับ b2 แก้ก่อน Phase 3 โดยคง envelope และตรวจ provenance ก่อนใช้ prior รวมถึง legacy

**H3 · F2/F4 — Parent completed โดยขาด evidence ราย task ยังเปิด downstream**  
[parseBaHandoff](../orchestrator/ba-handoff.ts#L24) ยอมรับ JSON object ที่มี userStories แต่ขาด AC [dependenciesMet](../orchestrator/workflow-engine.ts#L301) ใช้ stage status และ [stageBarrier](../src/data/execution-policy.ts#L59) ขณะที่ [evaluateReadiness](../src/data/readiness.ts#L214) ระบุ criteria UNVERIFIED ผล mock ผ่าน schema จริงและ CI approval แล้ว SA ถูกเรียก ทั้งที่ readiness ปิด SA กรณี full fixture ยังพบ review completed ทั้งที่ backend-unit และ frontend-unit ไม่มี evidence คาดหวังให้ตรวจหลักฐานที่ task registry บังคับก่อน dispatch แก้ก่อน Phase 3 โดยใช้ validator ร่วม ณ จุดส่งต่อ และทดสอบ shared/optional/skip โดยคง stage order

**H4 · F7 — Invalid team / unknown dependency ผ่าน Web admission**  
[getTeamConfig](../src/lib/projects-repo.ts#L129) ใช้ normalized team ที่มีค่า default เปิด agent เมื่อค่าไม่ใช่ boolean [validWorkflow](../src/data/workflow.ts#L80) ตรวจ edges ของ task ที่รู้จัก แต่ไม่ตรวจ key เกิน [startProjectRun](../src/lib/start-project-run.ts#L142) ใช้ข้อมูลที่ normalize แล้วและ taskWarnings ส่วน [readiness](../src/lib/readiness-snapshot.ts#L236) ตรวจ raw team และ registry Fixture `ba: "false"` กับบทบาทอื่นปิดทั้งหมดได้ INVALID_TEAM แต่ POST 202 และ outbound launch เลือก BA อีก fixture มี unknown dependency key ได้ UNKNOWN_TASK_ID แต่ POST 202 คาดหวัง fail closed ตรวจข้อมูลก่อน normalize และตรวจ key set ให้ตรงกันใน Phase 2.3 follow-up

### MEDIUM — ไม่เป็น blocker แยก

**M1 · F2/F5 — หลักฐานไฟล์หายและ metadata ขาด**  
[runEvidence](../src/lib/readiness-snapshot.ts#L62) ยอมรับ metadata ที่ไม่มีไฟล์และเทียบ artifact เฉพาะเมื่ออ่านไฟล์ได้ Fixture ลบ requirements.json แต่ handoff ยังมี content ได้ 2 completed และ system READY เช่นเดียวกับกรณีลบ requirement-meta.json ซึ่ง baseline ไม่อนุมัติ คาดหวังให้แสดงแหล่งหลักฐานและข้อจำกัดอย่างชัดเจน กำหนดเกณฑ์ handoff-only กับ legacy ใน Phase 2.3 follow-up และตรวจ path ของ QA ที่เก็บแบบ nested ใน Phase 4 ข้อนี้ยังไม่มีหลักฐานการ bypass approval ด้วยตัวเอง

**M2 · F3 — Legacy flag ให้สถานะ VERIFIED โดยไม่มี build ID**  
[validBuildInput](../orchestrator/qa-tasks.ts#L35) ตรวจ target เมื่อมีการส่ง target เข้ามา แต่ fallback ใช้ boolean flag [resolveQaData](../orchestrator/qa-tasks.ts#L123) ทำให้ review-report ที่มีเพียง testableBuild=true ได้ VERIFIED เมื่อกำหนด b2 คาดหวังให้แยก unknown identity จาก verified target ต้องตัดสิน policy สำหรับ legacy ก่อนปรับใน Phase 2.3 follow-up ยังไม่พบหลักฐานว่าผลนี้เป็นคนละ build จริง

**M3 · F5/F6 — สถานะ artifact เปลี่ยนโดยจำนวน output เท่าเดิมไม่กระตุ้น instant refresh**  
[AgentOffice.poll](../src/components/AgentOffice.tsx#L232) ใช้จำนวน output และ stage signature ภาพ Chrome แสดงผลถูกต้องหลัง visibility refresh ส่วนการเปลี่ยนไฟล์โดยไม่มี event ต้องรอ periodic refresh ผลกระทบคือความล่าช้าของสถานะ ควรวัดเวลาจริงและทดสอบโดยไม่ส่ง visibility event ใน Phase 2.3 follow-up ไม่พบหลักฐานว่าก่อให้เกิดการเปิดงานจาก snapshot ที่เปลี่ยนระหว่างอ่าน

### LOW — ไม่เป็น blocker

**L1 · F7 — Diagnostic ซ้อนกัน**  
[evaluateReadiness.check](../src/data/readiness.ts#L190) ใส่ STALE_ARTIFACT แล้ว caller เพิ่ม INVALID_ARTIFACT สำหรับชื่อเดียวกัน ผล QA fixture แสดงทั้งสอง code คาดหวังให้ใช้ root cause เดียวและแนะนำ refresh ก่อนแก้ไฟล์ ลดข้อความซ้ำใน Phase 2.3 follow-up โดยรักษา API contract

## K. Phase 3 Readiness Matrix

| Feature | Existing foundation | Missing prerequisites / Required changes | Risk / Blocker |
|---|---|---|---|
| Central Run Guard | evaluator, registry, approvalPolicy | ปิด H1–H4 และยืนยัน contract เดียวกัน | ตัดสินผิดเมื่อรวม rule / Yes |
| Server-side admission | POST, startProjectRun, taskWarnings | ตรวจ raw config, approval และ task eligibility ก่อนรับ | H1/H4 / Yes |
| Snapshot validation | snapshotId, project, revision, hash, configVersion, active ID | ผูกข้อมูลและ evidence กับ admission ตรวจ stale ก่อนเริ่ม | mismatch หลังอ่าน / Phase 3 |
| Transaction guard | SQLite BEGIN IMMEDIATE สำหรับ reservation | กำหนดขอบเขต check และ reserve ร่วมกัน | TOCTOU / Phase 3 |
| Worker-side recheck | snapshot file, stageBarrier และ context guards | ตรวจ approval, requirement, config, build, active run และ task evidence ก่อน invocation | H2/H3 / Yes |
| Idempotency | project launch ID และ same-run input hash | นิยาม request identity และผล replay | กดซ้ำหลังจบรอบ / Phase 3 |
| Duplicate execution prevention | activeLaunchId, activeManualRunId, reserveLaunch | ทดสอบข้าม process และ stale reservation | duplicate worker / Phase 3 |
| Execution lock | PID, launch table, QA executionLock | กำหนดเจ้าของและ recovery หลัง crash | lock ค้าง / Phase 3 |
| Concurrent requests | สอง POST ได้ 202/200 กับ ID เดียว | ทดสอบ contention และ failure ระหว่าง init กับ spawn | race / Phase 3 |
| CLI / Web conflict | CLI ใช้ runWorkflow โดยตรง Web ใช้ reservation | กำหนด boundary และการตรวจร่วมของ CLI, Web และ CI | overlapping runs / Phase 3 |
| Retry / resume validation | budget, --from, --force, same-run handoffs | ตรวจ revision และ evidence ใหม่ก่อน retry หรือ resume | stale output / H3 ก่อนเริ่ม |
| Publication safety | run/task/attempt, input hash, ตรวจ requirement ก่อน publish และตรวจ destination | ตรวจ producer, snapshot, attempt และความสดก่อน commit | stale publication / Phase 3–4 |

[Reservation](../src/lib/start-project-run.ts#L43) · [CLI options](../orchestrator/cli.ts#L79) · [Publish](../orchestrator/workflow-engine.ts#L861) · [Project outputs](../orchestrator/project-output.ts#L141)

รายการที่ระบุ Phase 3 หรือ 3–4 เป็นงานตามแผน ความเสี่ยงเหล่านี้ไม่ถูกนับเป็น Phase 2 failure โดยอัตโนมัติ

## L. Final Decision

**NO-GO สำหรับ Phase 3** ตามเกณฑ์ approval mismatch, invalid admission, QA ผิด build และ downstream ที่ใช้ completion โดยขาดหลักฐาน แม้กราฟและ regression เดิมผ่าน ก็ยังมีข้อผิดพลาดระดับ HIGH ที่ทำซ้ำได้

ขอบเขต remediation ที่เสนอเพื่อรออนุมัติ

1. แยก malformed approval จาก missing file และบังคับ raw config validation ให้ตรงกัน
2. รักษา build identity ของ QA planning artifacts ข้ามรอบ และตรวจ valid input ก่อน dispatch
3. ตรวจ task evidence ที่บังคับก่อนใช้ completed stage ส่งงานต่อ โดยรักษา shared stages, stage barrier และ approval flow
4. รัน fixture เดิมซ้ำทั้ง GET, POST และ mock worker เมื่อ invalid ต้องไม่มี downstream invocation ตรวจ positive cases, DAG, 72 regressions, type check, build และ Chrome อีกครั้งก่อนตัดสินใหม่

## M. Limitations & Decisions

- **Production NOT_VERIFIED** ตรวจประวัติ read-only ใน `../agent-runs` ได้ 12 รอบ ได้แก่ 10 web และ 2 smoke มี BA สำเร็จ 3 รอบเว็บ แต่ไม่มีชุดที่มี project identity, approved baseline และ QA trace ครบพร้อมกัน รอบ `web-0787` มี snapshot ขาด projectId และ `web-9863` มี projectId แต่ BA ล้มเหลว ไม่มีหลักฐาน production ยืนยัน H1–H4
- **Compatibility** ตรวจ diff และ regression ของ project, requirement/version, team, workflow, QA, approval, handoff, artifact publication, Follow/Stop, CLI flags, Web และ parallel paths พบ legacy workflow migration และ role/model definitions เดิม [migrateWorkflow](../src/data/workflow.ts#L145) ยังไม่พบ unauthorized breaking change ในขอบเขตที่ตรวจ ข้อมูลเก่าที่ขาด identity อาจใช้แทน BA ไม่ได้ตาม policy ที่อนุมัติแล้ว โปรเจกต์เก่าต้องสร้างหลักฐานใหม่เมื่อ policy กำหนด ไม่มีการสร้าง metadata ย้อนหลัง
- **ข้อจำกัดหลักฐาน** ไม่มี Phase 1 report แยก ไม่มีผลจาก production agent, หลักฐานผู้อนุมัติแบบลงลายเซ็น, การตรวจทุก interleaving, historical screenshot ของผู้ใช้จริง หรือการทดสอบทุก legacy project ภาพก่อน Phase 2 เป็น Git reconstruction ตามรายงาน 2.2
- **การตัดสินใจในการตรวจ** ใช้ HEAD ที่สะอาดเป็น baseline ใช้ mock child process สำหรับ Web และเรียก engine ด้วย snapshot ที่รับจริงใน process ทดสอบ ใช้ CI auto-approve เฉพาะ fixture ที่ทดสอบ gate หลัง BA ใช้ตัวอย่าง legacy และข้อมูลทดสอบที่ไม่มีความลับ ตัดภาพส่วนที่มี path ออก ไม่มีการเปลี่ยน business rule
- **ข้อจำกัดของ harness** ระหว่างตรวจพบ fixture ขาด status, snapshot อยู่ผิดตำแหน่ง และอ่าน 409 จาก selector ผิด จึงแก้เฉพาะ harness แล้วรันซ้ำ ใช้ผลสุดท้ายที่ valid สำหรับการตัดสิน ไม่แก้ assertion ของ existing tests
- **จุดหยุด** ส่งรายงานและหลักฐาน Phase 2.3 แล้ว รออนุมัติก่อน remediation หรือ Phase 3

