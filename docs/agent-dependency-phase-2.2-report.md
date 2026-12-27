# Phase 2.2 — Snapshot Consistency, Policy Verification & UI Regression

## A. Executive Summary

**PARTIAL · Phase 2.3 CONDITIONAL GO** ระบบยังเป็น Hybrid DAG มี Task readiness และ Stage dispatch แยกกัน โครงสร้างกราฟตรงกับ Phase 2.1 ทดสอบผ่าน 72/72 รายการ และตรวจ UI จริงด้วย Chrome บนข้อมูลชั่วคราว

ก่อนแก้ไขตรวจ Phase 2.1 report, audit, design, source และผลจริง 69/69 ผ่าน Type Check ผ่าน Git ที่ C:/Program Files/Git/cmd/git.exe พบงานค้างทั้ง tracked และ untracked จาก Phase ก่อน รวม NewProjectWizard.tsx นอกขอบเขต รักษางานเหล่านี้ไว้ ไม่ reset หรือ checkout ทับ ใช้ git archive ที่ HEAD 3197681 สำหรับเปรียบเทียบ UI

## B. Finding Resolution Matrix

| Finding | ก่อน → หลัง | Root cause และการแก้ | หลักฐาน | ข้อจำกัด |
|---|---|---|---|---|
| F1 | PARTIALLY_RESOLVED → PARTIALLY_RESOLVED | baseline เคยเชื่อ 01-approval เพียงอย่างเดียว เพิ่มการตรวจไฟล์จริง, Handoff, project/run, revision, hash และ decision รวมการตรวจกรณีปิด BA ใน Web | src/lib/requirement-versions.ts findBaBaseline, start-project-run.ts startProjectRun, execution-policy.ts approvalPolicy, readiness-api.test.ts และ workflow-engine.test.ts | ยังไม่ได้ dispatch Web จริงด้วย runner จำลองครบทุกกรณี |
| F2 | RESOLVED → RESOLVED | ตรวจ regression ของ stageExecutionStatus, completionEvidence และ completedTaskCount | src/data/readiness.ts evaluateReadiness, readiness-api.test.ts ครบ/บางส่วน/หาย/ล้มเหลว/stale | ไม่พบ production evidence สำหรับ unit, security และ database |
| F3 | PARTIALLY_RESOLVED → PARTIALLY_RESOLVED | การเลือก build ตามลำดับอ่านอาจปะปนผล แยก build/environment, ตรวจ identity, รักษา FAIL และแยก CONFIGURED จาก VERIFIED | orchestrator/qa-tasks.ts resolveQaData, readiness-snapshot.ts runEvidence, qa-tasks.test.ts และ readiness.test.ts | ยังไม่ยืนยันทั้ง 20 Task แบบ end-to-end ด้วย Handoff จริง และ legacy ที่ metadata ไม่ครบ |
| F4 | PARTIALLY_RESOLVED → PARTIALLY_RESOLVED | แยก SKIPPED จาก COMPLETED ตรวจหลักฐาน reusable และเทียบเนื้อหาไฟล์ก่อน reuse ส่ง dispatchReasons ให้ Tooltip | execution-policy.ts stageBarrier, workflow-engine.ts loadReusableHandoff, readiness.ts evaluateReadiness, readiness.test.ts | ยังไม่มี parity ครบทุก impact skip, retry และ optional Stage ที่ผสมกัน |
| F5 | PENDING → PARTIALLY_RESOLVED | ตรวจไฟล์และ metadata ที่ใช้จริงซ้ำ ตรวจ project, run, configuration และ revision ก่อนส่งผล ยืนยัน active ID ก่อนติดตามและยกเลิก polling เก่า | readiness-snapshot.ts readinessSnapshot, readiness-api.test.ts changeDuringRead, AgentOffice.tsx followRun และ Chrome | เป็นการตรวจความสอดคล้องแบบมีขอบเขต ยังไม่พิสูจน์ทุก interleaving หรือ atomic admission |
| F6 | PENDING → PARTIALLY_RESOLVED | ใช้ Playwright ในโฟลเดอร์ชั่วคราวกับ Chrome และ Git baseline | ภาพและ geometry ใน phase-2.2-evidence | ยังไม่ครบทุก interaction, viewport และ pixel diff |
| F7 | PENDING → PARTIALLY_RESOLVED | แยก diagnostic detail ของ duplicate/unknown/stage, rejection, snapshot changed, workflow invalid และ dispatch barrier | dependency-registry.ts, readiness.ts, readiness route, readiness-response.ts, WorkflowCanvas.tsx และ readiness.test.ts | ยังมี fallback READINESS_FAILED สำหรับ error ที่ไม่รู้ชนิด และไม่ครบทุก error path |

## C. Policy Parity Results

- **Web baseline** Fixture มี BA completed และไฟล์ตรงกัน แต่ไม่มี 01-approval ได้ approved=false เมื่อเพิ่ม 01-approval ได้ true และ SA พร้อมเมื่อปิด BA ทดสอบ reject, invalid, hash ผิด, revision ผิด และไฟล์เปลี่ยนแล้วได้ false ทั้ง baseline และ readiness การตรวจ admission ใน startProjectRun ผ่านการอ่าน code ยังไม่ได้ทดสอบ success POST ที่เปิด worker
- **CLI external** ใช้ fixture เดียวกันใน evaluator และ runWorkflow ที่มี fakeRunner ผลตรงกันเมื่อไม่มี approval, reject, revision ผิด, requirement hash ผิด, artifact hash ผิด และ valid approval ตรวจ user story หรือ requirement ID และ acceptance criteria คง SHA-256 ของ JSON.stringify ของข้อความต้นฉบับตาม hash() เดิม
- **Trust boundary** Team Configuration เป็น trusted configuration ตาม policy เดิม Hash ตรวจความสมบูรณ์ของเนื้อหา ไม่ยืนยันผู้อนุมัติและ metadata ไม่ใช่ลายเซ็นดิจิทัล
- **QA** ทดสอบทั้ง 20 Task ด้วย table-driven fixture เทียบ missing inputs ของ qaInputs กับ readiness ในกรณีข้อมูลครบ ตรวจ testable-build, integrated-build, target-build, execution-results และ test-cases ผ่าน resolver ที่ใช้ร่วมกัน เมื่อมีหลาย build โดยไม่ระบุ target จะระงับผลที่กำกวม เมื่อมี target จะกรองผลที่ระบุ build อื่น ผล FAIL ที่มีหลักฐานยังอยู่ในรายงาน ส่วน SKIPPED ไม่ถูกนับเป็น PASS
- **Configured target** คง policy เดิมของ QA-only ที่ใช้ targetBuild, environment และ targetUrl ครบเป็น input ได้ แสดง CONFIGURED แยกจาก VERIFIED หากมีหลักฐาน readiness จากผลการทำงานเดิม การเลือก target ไม่ได้ยืนยันว่า endpoint ใช้งานได้จริง
- **Dispatch** Task READY ยังถูกบล็อกระดับ Unit เมื่อ parent ยัง running หรือ failed, QA planning เต็ม หรือ execution lock ถูกใช้งาน ทดสอบ SKIPPED พร้อมหลักฐานถูกต้องและ stale ใน evaluator ส่วน regression เดิมครอบคลุม optional roles, impact skip และ reuse เมื่อ input hash ตรง ไม่ได้ทดสอบทุก combination กับ engine
- **Cross-run** ตรวจ taskId, runId, file content และ input hash ก่อน reuse ใน run เดิม ส่วน baseline ข้ามรอบตรวจ project และ revision เพิ่มเติม ยังไม่ได้พิสูจน์ผลข้าม build สำหรับ artifact ทุกประเภท

## D. Snapshot & Race Condition

ระหว่างการอ่าน เก็บข้อความของหลักฐานที่เลือกจริงและอ่านซ้ำก่อนคืนค่า เปรียบเทียบ project, team, workflow ทั้งชุด, requirement, version, run state และ active ID เมื่อเปลี่ยนให้โยน Snapshot changed API ลองใหม่หนึ่งครั้ง แล้วคืน 409 พร้อม code SNAPSHOT_CHANGED และคำแนะนำ Refresh Readiness หากยังไม่เสถียร

Fixture เปลี่ยน approval, handoff, artifact, requirement, team, workflow, active state และลบ project ระหว่างอ่าน ยืนยันการปฏิเสธ snapshot ที่เปลี่ยน ทดสอบการแก้ไฟล์ที่ชื่อเดิมและจำนวนไฟล์คงเดิม

บน Chrome ระงับ response เดิมไว้ จากนั้นลบ requirement และส่ง refresh ใหม่ด้วย visibilitychange ผลใหม่ยังคงอยู่เมื่อปล่อย response เก่า ทดสอบ 409, project switching, active run และ ID หมดอายุ การเปลี่ยน project ใช้ key เดิมและตรวจ projectId ใน response Polling คงเดิม 700 ms สำหรับ run และตรวจ readiness ทุก 20 วินาทีเมื่อ visible ไม่มี timer เพิ่ม

ยังไม่ได้ทดสอบ API retry สองครั้งซ้อนด้วย mutation จริงทุกครั้ง หรือการเปลี่ยนหลายไฟล์พร้อมกันแบบ ABA การอ่านซ้ำเพิ่ม I/O ของไฟล์ที่ใช้และ listRuns ไม่ใช่ transaction สำหรับ execution

## E. Browser Interaction

Chrome headless ผ่าน Playwright ในโฟลเดอร์ทดสอบแยก ใช้ Next dev บน localhost, SQLite ชั่วคราว, fixture state และ block ทุก POST ไปยัง /runs ไม่เรียก Agent จริง

| กลุ่ม | Expected | Actual |
|---|---|---|
| Missing requirement | Follow Run disabled มีเหตุผล | PASS |
| สร้างและเขียนทับ | พร้อมโดยไม่ reload | PASS |
| BA และ downstream | BA READY, SA BLOCKED | PASS |
| Workflow | dirty ปิดปุ่ม บันทึกแล้วใช้ config ใหม่ | PASS |
| Team | ปิดและเปิด BA แล้ว readiness เปลี่ยน | PASS |
| Loading, visibility และ delayed response | ผลเก่าไม่ทับผลใหม่ | PASS |
| ลบไฟล์ภายนอก | ปิด Follow Run หลัง refresh | PASS |
| API error | 409 แสดง Snapshot changed และปิดการเริ่มงาน | PASS |
| Active run | Follow และ Stop Following โดยไม่ POST | PASS |
| Expired active ID | ตรวจซ้ำและไม่เปิดรอบใหม่ | PASS |
| Project switching | สถานะแยกตาม project | PASS |
| Responsive | แสดงหน้า 390×844 | เก็บภาพแล้ว ยังไม่ยืนยันทุก breakpoint |

สรุป 11 กลุ่ม interaction ผ่านในการรันสุดท้าย 0 failed, 0 skipped ในชุดที่รัน ไม่เท่ากับการผ่านทั้ง 30 scenario ของโจทย์ ระหว่างเตรียมทดสอบพบ selector ที่ใช้ button แทน tab, fixture ค้างจากรอบก่อน และการอ่าน tooltip ระหว่างโหลด แก้ harness และรันใหม่แล้ว

**NOT_VERIFIED ใน browser** การกดเริ่มรอบใหม่ด้วย mock worker, approval และ artifact update ขณะกำลังติดตาม, UNVERIFIED และ dispatch reason ทุกชนิด, rapid configuration, unmount ขณะ fetch, network disconnect และการเปลี่ยน requirement ระหว่างติดตามจริง บางกรณีตรวจด้วย API fixtures แทน

## F. UI Preservation

ใช้ Git archive 3197681 ก่อน Phase 2 และสำเนา source ปัจจุบัน ทั้งสองใช้ Chrome เดียวกัน viewport 1440×960 locale th-TH, theme และ fixture เดียวกัน ไม่มี requirement เปิด 8 agents ปิด animation ตอนเก็บภาพ

- [Office ก่อน](phase-2.2-evidence/3651-office.png) / [Office หลัง](phase-2.2-evidence/3652-office.png)
- [Canvas ก่อน](phase-2.2-evidence/3651-canvas.png) / [Canvas หลัง](phase-2.2-evidence/3652-canvas.png)
- [Team](phase-2.2-evidence/team.png) / [Ready](phase-2.2-evidence/ready.png) / [Active](phase-2.2-evidence/active.png) / [Mobile](phase-2.2-evidence/mobile-final.png)

เปรียบเทียบ bounding rectangles จาก JSON คู่ภาพใน phase-2.2-evidence พบ Office 108 รายการและ Canvas 99 รายการตรงกันทั้งหมด รวม agent rows, desk, node, edge และพื้นที่ที่ selector วัดได้ ความแตกต่างที่ตั้งใจคือ readiness text, tooltip และ Follow Run disabled เมื่อขาด requirement ไม่มีการแก้ CSS, design tokens, template หรือ layout ไม่พบความต่างด้าน geometry ในรายการที่วัด ยังไม่ได้เปรียบเทียบทุก pixel, typography, animation, modal หรือ mobile กับภาพก่อน Phase 2 จึงไม่รับรอง pixel-perfect

## G. DAG Verification

| Graph | Before | After | Cycle | Registry issues |
|---|---|---|---|---|
| Task | 37 / 53 | 37 / 53 | 0 | 0 |
| Execution Unit | 27 / 39 | 27 / 39 | 0 | 0 |

ใช้ Kahn topological sort จาก registry จริงทั้งสองระดับ Roots ของ Task คือ analysis, analytics-test, regression ส่วน Unit คือ ba, analytics-test, regression Leaves ระดับ Task คือ review, security, ci, requirement-review, test-plan, automation-test-prep, test-report ระดับ Unit เปลี่ยน review/security เป็น review และ ci เป็น devops

ทดสอบ duplicate, unknown ID, missing producer, invalid stage, self-dependency และ cycle หลังรวม sa กับ ux-ui ผ่าน negative fixtures กราฟและ Shared Stage เดิมคงอยู่ QA planning limit 3 และ execution lock เดิมผ่าน regression ไม่มี scheduler ใหม่

## H. Test Results

| Command | Passed | Failed | Skipped |
|---|---:|---:|---:|
| npm run agent:test ก่อนแก้ | 69 | 0 | 0 |
| npm run agent:test หลังแก้ | 72 | 0 | 0 |
| node_modules\.bin\tsc.cmd --noEmit --incremental false | exit 0 | 0 | 0 |
| npm run build · Next.js 15.5.29 | exit 0 | 0 | 0 |
| Standalone lint | — | — | ไม่รองรับ |

เพิ่ม 3 tests และขยาย fixture เดิม ไม่มีการลด assertion ใช้ Playwright ชั่วคราวด้วย node capture.cjs และ node ui.cjs รวมตรวจกราฟด้วย node --experimental-strip-types --input-type=module ไม่ได้เพิ่ม browser script ลง package.json

## I. Files Changed

- ใหม่ รายงานนี้และไฟล์หลักฐานใน docs/phase-2.2-evidence/
- src/data/execution-policy.ts, dependency-registry.ts, readiness.ts, readiness-response.ts — approval, diagnostics, build evidence และ dispatch
- src/lib/requirement-versions.ts, start-project-run.ts, readiness-snapshot.ts — baseline, Web approval และตรวจ snapshot
- src/app/api/projects/[id]/readiness/route.ts — error code และ suggested action เพิ่มจาก error เดิม
- orchestrator/workflow-engine.ts, qa-tasks.ts — ตรวจ reuse, QA identity และแยก build
- src/components/AgentOffice.tsx, WorkflowCanvas.tsx — ยืนยัน active run, abort polling, error และ tooltip
- tests/orchestrator/readiness-api.test.ts, readiness.test.ts, qa-tasks.test.ts — เพิ่ม fixtures และ regression
- ไม่มี dependency หรือ configuration ใหม่ใน repository Playwright อยู่ในพื้นที่ชั่วคราวตามที่อนุมัติ

## J. Compatibility & Performance

คง CLI commands, Team Configuration, QA mode, Shared Stage, execution order และ Follow/Stop Following ใช้บริการ versioning, run state, approval, polling และ QA resolver เดิม เพิ่ม GET ยืนยัน run เฉพาะเมื่อเลือกติดตาม active ID และอ่านหลักฐานซ้ำใน Snapshot ไม่มี Runtime LLM Call เพิ่ม ไม่ได้วัดโหลดจริงของ project ที่มีประวัติจำนวนมาก

## K. Issues & Limitations

- Baseline เก่าที่ไม่มี metadata, handoff หรือ approval ที่ตรวจสอบได้อาจใช้แทน BA ไม่ได้ แม้มีไฟล์เดิมอยู่ ถือเป็นข้อจำกัดด้าน compatibility ตาม policy ที่อนุมัติไว้ ไม่แก้ไขไฟล์เก่าหรือสร้าง metadata ทดแทน
- QA execution ที่ไม่มี build หรือ environment ยืนยันไม่ได้จะถูกตัดออกจากผลรวม ข้อมูลบางชนิดยังไม่มี requirementHash หรือ build ID ใน schema เดิม จึงตรวจ hash เฉพาะเมื่อมีหลักฐานตาม contract ที่รองรับ
- เลือก fail-closed เมื่อหลาย build หรือ environment กำกวม และคง QA-only configured target ตาม policy เดิม ไม่เพิ่ม authentication หรือ signature
- ไม่พบ run evidence ในโฟลเดอร์ agent-runs เริ่มต้น Production evidence เป็น NOT_VERIFIED ไม่มีการแก้ข้อมูลจริง ระบบทดสอบใช้ไฟล์ชั่วคราวเท่านั้น
- Git baseline เป็น revision ก่อน Phase 2 ที่พบใน clone ไม่ใช่ภาพจากเครื่องผู้ใช้ในอดีต สภาพแวดล้อม render ปัจจุบันใช้ร่วมกันทั้งสองรุ่น

## L. Phase 2.3 Readiness

**CONDITIONAL GO** สำหรับ Final Re-Audit โดยใช้ภาพ, fixture และผลทดสอบชุดนี้เป็นหลักฐาน ตรวจเพิ่ม Web admission กับ mock worker, QA 20 Task จาก handoff ที่มี identity ครบ, optional/impact skip, stale reuse และ browser interaction ที่เหลือก่อนสรุปความพร้อม Phase 3

หยุดหลัง Phase 2.2 รออนุมัติก่อนเริ่ม Phase 2.3 หรือ Phase 3
