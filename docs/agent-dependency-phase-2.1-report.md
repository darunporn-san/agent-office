# Phase 2.1 — Execution Policy Alignment & Readiness Remediation

## Implementation Status

**PARTIAL** — แก้ไข F1–F4 ตาม Audit และรันการทดสอบด้วย Fixture แล้ว ผลผ่าน 69/69 รายการ ยังมีข้อจำกัดด้านความครอบคลุมของ policy parity และหลักฐานจากระบบจริง

## Findings และ Before / After

| Finding | Root cause และผลหลังแก้ | สถานะ |
|---|---|---|
| F1 Approval Policy | เดิม QA ใช้ผลจากการไม่เลือก BA เป็นเงื่อนไขอนุมัติ และ CLI ใช้เพียงรายการ externalArtifacts ขณะนี้ approvalPolicy ตรวจ decision, revision, approved baseline หรือ QA approval ที่ตรง revision ส่วน CLI ตรวจ decision, revision, requirement hash, artifact hash และโครงสร้าง BA ก่อนใช้ | PARTIALLY_RESOLVED |
| F2 Task Completion | เดิม Snapshot ใช้สถานะ Stage กับทุก Task ขณะนี้แยก stageExecutionStatus, executionStatus และ completionEvidence โดยนับเฉพาะผลที่ยืนยันได้ กรณีไม่ครบแสดง UNVERIFIED และเก็บสถานะ Stage เดิม | RESOLVED |
| F3 QA Derived Inputs | เดิม Snapshot ขาด derived inputs ที่ qaInputs สร้างได้ ขณะนี้ใช้ resolveQaData ร่วมกัน รวม build, target, execution-results และ test-cases พร้อมตรวจ identity, QA payload, revision และ build | PARTIALLY_RESOLVED |
| F4 Dispatch Eligibility | เดิม Unit ใช้ความพร้อมของ Task เป็นหลัก ขณะนี้แยก dispatchBlockers สำหรับ parent Stage, active execution, QA planning limit และ execution lock คงลำดับ dispatch และ Shared Stage เดิม | PARTIALLY_RESOLVED |

## Files Created / Modified

- ใหม่ src/data/execution-policy.ts สำหรับ approvalPolicy, approvedExternalArtifact, stageBarrier และ QA_PLANNING_LIMIT
- orchestrator/config.ts เพิ่มชนิด approval สำหรับ External Artifact
- orchestrator/workflow-engine.ts ใช้ policy ร่วม ตรวจ external BA และส่ง identity ให้ QA resolver
- orchestrator/qa-tasks.ts แยก resolveQaData, validQaArtifact และ validBuildInput จาก logic เดิม
- src/data/projects.ts, src/lib/requirement-versions.ts, src/lib/start-project-run.ts ส่งสถานะอนุมัติของ baseline จากหลักฐาน Stage เดิม
- src/data/readiness.ts ตรวจ evidence และ dispatch แยกกัน ใช้ QA resolver และ policy ร่วม
- src/lib/readiness-snapshot.ts และ src/data/readiness-response.ts แยกสถานะ Stage กับ Task และส่งเหตุผล dispatch
- src/components/WorkflowCanvas.tsx ปรับ mapping ของ Done ตาม evidence
- tests/orchestrator/workflow-engine.test.ts, qa-tasks.test.ts, readiness.test.ts, readiness-api.test.ts เพิ่มกรณี parity และปรับ fixture ให้ตรงกับ identity และ approval policy

## Shared Policies และ Policy Parity

- CLI ที่ปิด BA ต้องระบุ approval ใน entry ของ externalArtifacts.ba สำหรับ requirements.json ที่ .agent-office/artifacts/requirements.json โดยมี decision เป็น approve, requirementVersion ตรงกับรอบ และ requirementHash กับ artifactHash เป็น SHA-256 ของ JSON.stringify ของข้อความต้นฉบับแต่ละไฟล์ตาม hash() เดิม ตรวจ user story หรือ requirement ID และ acceptance criteria ด้วย
- การยืนยันนี้ใช้ Team Configuration เป็นแหล่งข้อมูลที่เชื่อถือได้ Hash ตรวจความตรงกันของเนื้อหา ไม่ยืนยันตัวบุคคลที่อนุมัติ
- สำหรับ Project baseline ใช้หลักฐาน 01-approval ที่ completed และ revision กับเนื้อหาตรงกัน การอนุมัติที่รอ ถูกปฏิเสธ หรือไม่ถูกต้องมีผลเหนือการใช้ external input ใน evaluator
- QA ใช้ resolveQaData จาก orchestrator/qa-tasks.ts ทั้งใน Snapshot และ qaInputs ตรวจ project, run, producer, version และ target ที่ระบุ การตั้งค่า targetBuild, environment และ targetUrl ครบยังใช้เป็น testable-build ตาม policy เดิม
- Dispatch แยกจาก Task readiness โดยใช้ stageBarrier และ QA_PLANNING_LIMIT ร่วมกับ engine การรันขนานและ executionLock ยังคงอยู่ใน workflow-engine.ts

## Regression และ DAG Verification

| การตรวจ | ผล |
|---|---|
| npm run agent:test | 69 ผ่าน 0 failed 0 skipped จากเดิม 66 และเพิ่ม 3 tests |
| Type Check | node_modules\.bin\tsc.cmd --noEmit --incremental false ผ่าน |
| Production Build | npm run build ผ่าน Next.js 15.5.29 |
| Lint | ขั้นตรวจของ Next Build ผ่าน ไม่มีสคริปต์หรือ ESLint config แยก |
| Task DAG | Kahn topological sort ผ่าน 37 nodes 53 edges ไม่มี registry issue |
| Execution Unit DAG | Kahn topological sort ผ่าน 27 nodes 39 edges ไม่มี registry issue |

หลักฐานทดสอบ

- workflow-engine.test.ts ทดสอบ CLI ทั้งไม่มี approval, rejected, revision ผิด, hash ผิด และ approved ถูกต้อง เปรียบเทียบกับ evaluator จาก input เดียวกัน ปรับ expected behavior ของ external artifact ตามการอนุมัติของผู้ใช้
- readiness-api.test.ts ตรวจ Stage สำเร็จพร้อมหลักฐาน BA ครบ บางส่วน ไม่มีหลักฐาน เปลี่ยน revision และ Stage failed จำนวน completedTaskCount แยกได้ 2, 1 และ 0 ตามหลักฐาน
- qa-tasks.test.ts ตรวจ build flag, identity ผิด, version, test cases, regression และ report รวม QA-only planning ที่รันขนาน ปรับ projectId ของ mock ให้ตรงกับ project snapshot และใช้ approved API input ที่มี flag จริง
- readiness.test.ts ตรวจ approval pending, invalid, reject, disabled BA, parent running/failed, executionLock และ planning limit รวมกราฟและ shared stage เดิม
- ใช้ mock และ fixture เท่านั้น ไม่มี LLM call เพิ่ม ไม่มีการแก้ CSS, layout, prompt, model, database schema หรือกราฟ

## Remaining Issues และ Assumptions

- F1 ยังไม่ได้ทดสอบ baseline จาก Web จริงทุกกรณี การอนุมัติผ่าน Team Configuration อาศัยความน่าเชื่อถือของผู้แก้ config และการอนุมัติของ QA ยังคงใช้ approved inputs ที่ผูก revision ตามระบบเดิม
- F2 เมื่อไม่มีหลักฐานเฉพาะ database, unit หรือ security ระบบแสดง UNVERIFIED ไม่สร้างผลสมมติ ยังไม่ได้ตรวจ Handoff จากรอบ Production
- F3 ยังไม่ได้ทำ end-to-end parity ทุก QA Task โดยเฉพาะข้อมูลเก่าที่ไม่มี identity ครบ, ผลทดสอบที่ไม่ใช่ completed และผลจากหลาย build เมื่อไม่ได้กำหนด targetBuild
- F4 ยังมีกรณี optional Stage, impact skip และการ reuse ข้ามรอบที่ต้องทดสอบเพิ่มเติม Snapshot ประเมินจากข้อมูลที่มี ส่วน execution ใช้ promise และ lock จริง
- F5–F7 และ Phase 3–5 อยู่นอกขอบเขต Visual Regression และ browser interaction ยังไม่ได้ตรวจตามข้อจำกัดเดิม

## Phase 2.2 Readiness

**CONDITIONAL GO** สำหรับตรวจสอบและปิดช่องว่างที่เหลือ แนะนำทดสอบ Web baseline, QA evidence จากรอบจริงที่บันทึกไว้ และ parity ของ optional Stage ก่อนใช้ผล readiness เป็นข้อบังคับที่ execution layer

หยุดหลัง Phase 2.1 รออนุมัติจากผู้ใช้ก่อนเริ่ม Phase 2.2 หรือ Phase 3
