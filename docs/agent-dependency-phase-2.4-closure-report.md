# Phase 2.4 — Final Closure & Phase 3 Readiness

อ้างอิง: [phase-2.4-report](agent-dependency-phase-2.4-report.md), [phase-2.3-audit](agent-dependency-phase-2.3-audit.md) ผลทั้งหมดเป็น **FIXTURE_VERIFIED / PRODUCTION_NOT_VERIFIED** (temp DB, mock child process, mock runner, Runtime LLM calls = 0)

## 1. H1–H4 Final Status

| ID | สถานะ | หมายเหตุ |
|---|---|---|
| H1 Approval | RESOLVED | ไม่มี regression (4 subtests เดิมผ่าน) |
| H2 Cross-build QA | RESOLVED (ตาม build-bound policy) | cross-build reuse ยังไม่อนุมัติ (ดู 5) |
| H3 AC dispatch | **RESOLVED สำหรับ Acceptance Criteria** (Web + Project Workflow + Legacy CLI) | ส่วน unit-test evidence แยกเป็นข้อ 3: **ยังเปิด** |
| H4 Team/Workflow | RESOLVED | migration safety ที่เหลือแยกเป็นข้อ 4: **รอตัดสินใจ** |

## 2. Legacy CLI Policy Parity (H3)

- **Change:** [workflow-engine.ts](../orchestrator/workflow-engine.ts) ถอดการจำกัดเฉพาะ `workflow` ออก ตอนนี้ SA ต้องมี BA handoff ที่ (1) `agent === "ba"` (2) `requirementVersion` ตรงกับรอบ (3) มี `requirements.json` ผ่าน `validApprovedRequirements` (ฟังก์ชันเดียวกับ approval policy) ใช้กับ Web, project workflow และ CLI เหมือนกัน; external approved artifact (BA ปิด) ใช้ path เดิม ไม่เปลี่ยน
- **Test:** `H3 parity` ใน [phase24-remediation.test.ts](../tests/orchestrator/phase24-remediation.test.ts) รัน fixture เดียวกันผ่าน CLI (ไม่มี snapshot) และ Web (snapshot จาก admission) 6 กรณี: valid, missing AC, `{}`, UNVERIFIED (AC ว่าง), wrong revision, wrong producer
  - Valid → SA เรียก 1 ครั้งทั้งสองเส้นทาง; ที่เหลือ → **SA = 0 ทั้งสองเส้นทาง**
- **Stale:** ครอบคลุมด้วยการเทียบ revision ของรอบปัจจุบัน และ baseline ที่ตรวจ hash ใน admission (H1) ไม่มีเส้นทาง "stale" แยกใน CLI (CLI รันกับ requirement ปัจจุบันเสมอ)
- **Behavioral change (Breaking สำหรับ fixture/CLI):** BA output ที่ไม่มี requirements.json/AC จะไม่ทำให้ SA เริ่มอีกต่อไป ผมแก้ fixture ของ test เดิม ไม่ลด assertion: ใส่ BA output ที่มี AC ใน `makeHandoff` (ค่าคงที่ `BA_OUTPUT`), เพิ่ม `userStories` ใน test "BA, SA and Tester ...", เปลี่ยน markdown fixture ให้มีบล็อก `## AC-01` และเพิ่ม `requirements.json` ใน test publish-docs, และให้ run แรกของ test "workflow toggles" ใช้ BA ที่ไม่มี AC ต่อไป (ยืนยัน SA = blocked)
- ความพยายามกู้ "failure before fix" ของ CLI: test ผ่านจริงหลังแก้เท่านั้น ผมไม่ได้รันซ้ำบนโค้ดก่อนแก้ แต่ 83 tests เดิมที่ใช้ BA ไม่มี AC ล้มทันทีเมื่อถอดการจำกัด (6 ข้อ) ซึ่งเป็นหลักฐานว่า CLI path เคยอนุญาต input นี้

## 3. Unit Test Evidence Contract (ตรวจสอบเท่านั้น ยังไม่เปลี่ยน)

**ข้อเท็จจริงจาก source:**

| ประเด็น | หลักฐาน |
|---|---|
| Registry | `review` และ `security` depend on `backend-unit`, `frontend-unit` ([workflow.ts#L36](../src/data/workflow.ts#L36)); evidence ที่ต้องการคือ flag `backendUnit` / `frontendUnit` === true ([dependency-registry.ts](../src/data/dependency-registry.ts), [readiness.ts#L66](../src/data/readiness.ts#L66)) |
| Producer | **ไม่มี** prompt ([backend.md](../.claude/agents/backend.md), frontend.md), orchestrator หรือ schema ใดสร้าง flag นี้ backend.md สั่งแค่ "รัน relevant unit … tests" และ handoff schema ไม่มีฟิลด์ผล test |
| Test runner | ไม่มี deterministic runner ใน orchestrator: agent เป็นผู้รัน test เอง; มีเพียง `commands[].exitCode` ใน raw ของ ChatGPT runner ซึ่งไม่ถูกนำมาเป็นหลักฐาน |
| Engine dispatch | stage `review` `dependsOn: ["backend","frontend"]` ([workflow-engine.ts#L103](../orchestrator/workflow-engine.ts#L103)) ใช้ stage status เท่านั้น ไม่ตรวจ registry evidence |
| Readiness | ตามที่ 2.3 พบ readiness ถือ `backend-unit`/`frontend-unit` UNVERIFIED และ review ไม่พร้อม ขณะที่ engine เรียก Reviewer ได้ |

**ข้อสรุป:** Required Dependency `backend-unit` / `frontend-unit` ของ Review **ถูก bypass** ใน Existing Workflow Engine และไม่มี producer ที่ผลิตหลักฐานจริงได้ จึงบังคับทันทีไม่ได้ (จะบล็อก Reviewer ทุกรอบ) ตามข้อกำหนด: **รายงานเป็น Phase 3 Blocker จนกว่าจะอนุมัติ policy** ไม่มีการแก้โค้ดหรือสร้าง flag สมมติ

### Proposed Review Dependency Policy (รออนุมัติ ไม่ได้ implement)

| | Before | After (เสนอ) |
|---|---|---|
| Review start | stage backend/frontend completed | **เหมือนเดิม** Code Review เริ่มได้เมื่อ source พร้อม (ไม่เปลี่ยน graph) |
| Review completion | ไม่ตรวจ unit evidence | ต้องมี `unit-test-evidence` ที่ VERIFIED ตาม scope (backend เปิด → backend evidence, frontend เปิด → frontend evidence) ไม่เช่นนั้นผล Review = `blocked` ไม่ใช่ `completed` |
| QA execution ที่ใช้ build | ใช้ flag จาก result.json | ตรวจ evidence เดียวกันตาม scope ก่อน dispatch |
| Evidence | flag ที่ไม่มีใครสร้าง | artifact ที่ orchestrator (ไม่ใช่ agent) สร้างจาก test runner แบบ deterministic |

โครงสร้าง evidence ที่เสนอ (`unit-test-evidence.json` ต่อ backend/frontend):
`projectId, runId, requirementVersion, taskId, scope, command, exitCode, testCount, passed, failed, artifactRef (log path + sha256), targetBuild?, finishedAt` — VERIFIED เมื่อ exitCode = 0, testCount > 0, failed = 0, revision/run ตรงกัน

**ทางเลือก:** (A) ข้างบน — deterministic, ต้องมี test command ต่อโปรเจกต์ (config ใหม่) และ runner ใน orchestrator; (B) ให้ agent รายงาน flag พร้อมหลักฐาน — ทำง่ายแต่ไม่ deterministic ไม่แนะนำ; (C) คง bypass ไว้โดยอนุมัติเป็นข้อยกเว้นอย่างเป็นทางการ **ต้องมี Business Decision ก่อนแก้ใดๆ**

## 4. Workflow Migration Safety (ตรวจสอบ + characterization test)

เพิ่ม [workflow-migration.test.ts](../tests/orchestrator/workflow-migration.test.ts) บันทึกพฤติกรรมปัจจุบัน (ไม่ใช่ policy ใหม่):

| กรณี | พฤติกรรมปัจจุบัน | สถานะ |
|---|---|---|
| Valid legacy (legacy ids) | migrate เป็น template | ตามสัญญาเดิม ✔ |
| Unknown dependency key | ปฏิเสธ `Invalid stored workflow` | ✔ fail closed |
| Unknown disabled id | ปฏิเสธ | ✔ fail closed |
| Key ครบ + edges ต่าง (older template **หรือ custom**) | **reset เป็น template เงียบๆ** | ⚠ PENDING_DECISION |
| Key ครบ + circular edge | **reset เป็น template เงียบๆ** | ⚠ PENDING_DECISION |

สำคัญ: template เป็นเจ้าของ DAG (`validWorkflow` ปฏิเสธ edges ที่ต่างจาก template ทุกกรณี) จึงไม่มี "valid custom workflow" ในสัญญาปัจจุบัน ผลที่เกิดคือ workflow ที่ถูก reset เป็น template ที่ valid เสมอ **ไม่ใช่ invalid workflow ที่เริ่ม execution** แต่ความตั้งใจเดิมของ config หายไปโดยไม่แจ้ง และ test เดิม (qa-tasks "previous" edges ของ `test-report`) กำหนดให้ migrate กรณีนี้ จึงแก้โดยไม่เปลี่ยน Legacy Migration Contract ไม่ได้ ไม่มีการแก้/ลบ workflow ที่เก็บไว้ (migrate ทำในหน่วยความจำ ไม่ write-back)

### Migration Plan ที่เสนอ (รออนุมัติ ยังไม่แก้)
- **Before:** ทุก config ที่มี key ถูกต้อง แต่ edges ผิด → reset เป็น template
- **After (แนะนำ):** migrate เฉพาะ config ที่ edges ตรงกับ *legacy template fingerprint ที่ลงทะเบียนไว้* (เช่น `test-report` รุ่นก่อน) ส่วนอื่น (custom, cycle) → throw `INVALID_WORKFLOW` เหมือนกรณี unknown key (readiness/admission แสดง 409 แล้ว) ไม่ write-back ผู้ใช้บันทึกใหม่ผ่าน Workflow UI
- **ทางเลือก:** reset ต่อไปแต่ส่ง warning code ใน readiness; หรือคง behavior เดิมแล้วบันทึกเป็นข้อจำกัด
- **ผลกระทบ:** project ที่มี edges custom (ถ้ามี) จะเริ่มรอบไม่ได้จนกว่าจะบันทึกใหม่ ต้องรู้ fingerprint ของ template เดิมก่อน (ผมไม่มี version history ใน repo นอกจากกรณีใน test)

## 5. Cross-build Artifact Reuse (ไม่เปลี่ยน)

คง build-bound QA planning policy จาก Phase 2.4 ไม่อนุมัติ cross-build reuse **Future Improvement (Phase 4 เท่านั้น ไม่ implement):** Build-independent Test Plan / Test Cases; Requirement-based, API Contract-based และ UI Contract-based Invalidation; Build-bound Execution Results; Selective Re-run

## 6. M1, M2, M3, L1 — Blocker Assessment

| ID | Severity (ไม่ลด) | Evidence (2.3) | Phase 3 Blocker | Phase ที่แนะนำ | เหตุผลที่เลื่อน |
|---|---|---|---|---|---|
| M1 หลักฐานไฟล์หาย / metadata ขาด | MEDIUM | fixture ลบ requirements.json ยัง READY; ลบ requirement-meta.json ได้ 2 completed | **No** (ไม่มีหลักฐาน approval bypass; baseline ไม่อนุมัติ) | Phase 3 Worker-side recheck / Phase 4 | ต้องนิยาม handoff-only vs legacy ซึ่งเป็น business rule; Worker recheck ต้องตรวจไฟล์จริงอยู่แล้ว |
| M2 legacy flag ได้ VERIFIED ไม่มี build id | MEDIUM | review-report ที่มี `testableBuild=true` ได้ VERIFIED เมื่อ target b2 | **No** (ไม่มีหลักฐานเป็นคนละ build จริง; ต้องมีการ approve policy legacy) แต่ **ต้องอยู่ใน scope Worker-side recheck** | Phase 3 | policy legacy ยังไม่ตัดสิน |
| M3 poll ไม่ refresh ทันที | MEDIUM | AgentOffice.poll ใช้ output count + stage signature | No (latency เท่านั้น; ไม่พบ launch จาก snapshot เปลี่ยน) | Phase 5/UI | ต้องแก้ UI/ต้องวัดเวลา อยู่นอกขอบเขต Backend |
| L1 Diagnostic ซ้อน STALE+INVALID | LOW | QA fixture แสดงสอง code | No | ภายหลัง | ไม่กระทบ admission |

## 7. Test Results / DAG / Runtime

| รายการ | ผล |
|---|---|
| Baseline (2.4 report) | 83 pass |
| เพิ่มในรอบนี้ | +2 (H3 Web/CLI parity, workflow migration characterization) |
| รวม | **85 total, 85 passed, 0 failed, 0 skipped** |
| Type check | exit 0 |
| Production build | exit 0 |
| Lint / Browser | NOT_VERIFIED (ไม่มี lint script) / NOT_RUN (ไม่มี UI change) |
| DAG | Task 37 nodes / 53 edges; Unit 27 / 39; circular 0; registry issues 0 (graph.mjs ของ 2.3) |
| Runtime LLM calls เพิ่ม | **0** (mock runner เท่านั้น) |

## 8. Files Changed (รอบนี้)

- [orchestrator/workflow-engine.ts](../orchestrator/workflow-engine.ts) — ถอด scope `workflow`, เพิ่มตรวจ producer/revision ของ BA handoff
- [tests/orchestrator/workflow-engine.test.ts](../tests/orchestrator/workflow-engine.test.ts) — fixture BA ที่ valid (ไม่ลด assertion)
- [tests/orchestrator/phase24-remediation.test.ts](../tests/orchestrator/phase24-remediation.test.ts) — +H3 parity
- [tests/orchestrator/workflow-migration.test.ts](../tests/orchestrator/workflow-migration.test.ts) — ใหม่
- docs: report นี้ ไม่มีการแก้ UI/CSS/prompt/model/DB schema/dependency graph และไม่มี git commit

## 9. Remaining Business Decisions

1. **Unit test evidence:** อนุมัติ A / B / C ในข้อ 3 และกำหนดแหล่งที่มาของ test command ต่อโปรเจกต์
2. **Workflow migration:** อนุมัติ fingerprint-only migration (แนะนำ) / reset+warning / คงเดิม
3. (ไม่บล็อกรอบนี้) policy legacy build flag (M2) และ cross-build reuse (Phase 4)

## 10. Assumptions & Verification Limitations

- Review bypass สรุปจาก source + audit 2.3 repro ไม่ได้รัน full-stack workflow ใหม่ในรอบนี้
- ไม่มี production evidence; ไม่มีการรัน Chrome/geometry เพราะไม่มี UI change
- Atomic admission / race ยังเป็น Phase 3
- Legacy fingerprint ของ template เดิมมีเพียงตัวอย่างใน test เดียว

## 11. Phase 3 Decision

**NO-GO (ถูกจำกัดด้วยการตัดสินใจ ไม่ใช่ข้อบกพร่องโค้ดที่ค้างอยู่)**

- ผ่านเกณฑ์: H1, H2, H4 ไม่ regress; H3 AC policy สอดคล้อง Web/CLI; invalid workflow (unknown key/disabled id) ไม่สามารถเริ่มได้; 85/85, tsc, build, DAG ผ่าน; ไม่มี Critical/High ที่ reproduce ได้
- **ไม่ผ่าน:** Required Unit Test Evidence ของ Review ยังมี policy bypass ที่ยังไม่ได้จัดการ (ข้อ 3) ซึ่งเกณฑ์ GO ระบุไว้ชัดเจน และกรณี migration reset เงียบๆ ต้องรอตัดสินใจ

เปลี่ยนเป็น **CONDITIONAL GO** ได้ทันทีเมื่อผู้ใช้ตัดสินข้อ 1 (แม้เลือก C ที่อนุมัติ bypass อย่างเป็นทางการ) และข้อ 2 **หยุดแล้ว ไม่เริ่ม Phase 3**
