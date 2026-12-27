# Phase 2 — Agent Readiness API & UI Integration

## Implementation Status

**PARTIAL** — เชื่อม Readiness API, Agent Office และ Workflow Canvas แล้ว ผลทดสอบอัตโนมัติและ Production Build ผ่าน ยังขาดหลักฐาน Visual Regression และการทดสอบ interaction ในเบราว์เซอร์จริง

## Files

| ไฟล์ | การเปลี่ยนแปลง |
|---|---|
| src/lib/readiness-snapshot.ts | เพิ่มบริการรวบรวมข้อมูลจริงและสรุปผลจาก Phase 1 |
| src/app/api/projects/[id]/readiness/route.ts | เพิ่ม GET แบบ local-only และ private, no-store |
| src/data/readiness-response.ts | เพิ่ม contract, validation และข้อความสถานะที่ใช้ร่วมกัน |
| tests/orchestrator/readiness-api.test.ts | เพิ่ม integration test ด้วย SQLite และไฟล์ชั่วคราว รวม React smoke test |
| src/components/AgentOffice.tsx | เชื่อมสถานะทีม, Tooltip, Follow Run และ refresh |
| src/components/WorkflowCanvas.tsx | ใช้สถานะจาก API และเปิดให้แก้ Task ที่ Blocked |
| src/lib/start-project-run.ts | แยกตัวอ่าน active launch และ manual run ให้บริการ Snapshot ใช้กฎเดิมร่วมกัน |
| src/data/readiness.ts | แก้การประเมิน Shared Stage เมื่อผลภายใน Stage เก่าหรือใช้ไม่ได้ ให้ Stage สร้างผลใหม่ได้โดยยังตรวจ Task แยกกัน |

## Functional Changes

- Snapshot ใช้ Project, Team, Workflow, QA settings, Requirement, revision, Handoff, approval และ run state จากบริการเดิม ตรวจการเปลี่ยนข้อมูลระหว่างอ่านและลองใหม่หนึ่งครั้งเมื่อ Snapshot เปลี่ยน
- API คืนข้อมูลสถานะราย Task และ Agent รวม execution units, active run, เหตุผลและคำแนะนำ ใช้ hash ระบุ Snapshot ไม่ส่งเนื้อหา Requirement หรือ Artifact ต้นฉบับ
- Agent Office ใช้ข้อความสถานะเดิมและ Tooltip แสดง Readiness, Execution และ Freshness แสดงเฉพาะ Agent ที่เปิดใช้งาน
- Canvas ใช้ Readiness จาก API สำหรับ node และรายละเอียด คงปุ่มแก้ configuration ให้ใช้งานได้เมื่อรอ dependency ส่วน Agent ที่ปิดและงานที่กำลังทำอยู่ยังมีข้อจำกัดเดิม
- Follow Run ปิดการเริ่มรอบใหม่ระหว่างโหลด เมื่อข้อมูลไม่ผ่าน validation หรือมี Workflow ที่ยังไม่บันทึก หากรู้ ID ของรอบที่กำลังทำงานให้ติดตามรอบนั้นโดยตรง ใช้ POST เดิมเฉพาะเมื่อเริ่มรอบใหม่
- Refresh หลังบันทึก Requirement, Team, Workflow, approval และเมื่อความคืบหน้าเปลี่ยน รวมเมื่อกลับเข้า tab ยกเลิกคำขอเก่าที่ถูกแทนที่และตรวจ Project ID ก่อนใช้ผล

## UI Preservation

ใช้ component, layout, node positions, edge, สีและ CSS เดิม การเปลี่ยนแปลงที่ตั้งใจคือข้อความและตัวบ่งชี้สถานะ, Tooltip, การแสดงเฉพาะ Agent ที่เปิด และปุ่ม Follow Run ตามความพร้อม

**Visual Regression ยังตรวจไม่ได้** โปรเจกต์ไม่มี Playwright หรือ screenshot suite และ browser access host ไม่พร้อมใช้งาน หน้าต่าง Chrome ที่เปิด Agent Office ถูกย่ออยู่ เครื่องมือที่เชื่อมต่อไม่สามารถคืนหน้าต่างเพื่อเก็บ baseline ได้ จึงยังยืนยันตำแหน่ง ขนาด Responsive Layout และความแตกต่างที่ไม่ได้ตั้งใจจากภาพจริงไม่ได้

## Test Results

| การตรวจ | ผล |
|---|---|
| Phase 1 ก่อนเริ่ม | 10/10 ผ่าน |
| Unit และ Regression เดิม | 65/65 ผ่าน |
| Integration ใหม่ | 1/1 ผ่าน รวม API และ React render ตอนโหลด |
| npm run agent:test | 66/66 ผ่าน ไม่มีรายการข้าม |
| Type Check | node_modules\.bin\tsc.cmd --noEmit --incremental false ผ่าน |
| Lint | ขั้นตอนตรวจของ Next Build ผ่าน โปรเจกต์ไม่มีสคริปต์ Lint หรือ ESLint config แยก |
| npm run build | ผ่าน Next.js 15.5.29 มี route readiness ในผล Build |
| Visual และ browser interaction | ยังไม่ได้ยืนยัน |

Integration test ครอบคลุม Requirement ที่หาย ว่าง มี NUL ถูกแก้และถูกลบ การเปิดปิดทีมและ Task, Approval, Artifact หาย, Stale, Failed + Ready, Active Run, การตอบ 403/404/409, การตรวจ Project ID และการปิด Follow Run ตอนโหลด ยังไม่ได้ทดสอบการคลิก Stop Following, การสลับ Project ระหว่าง request หรือการตอบกลับผิดลำดับในเบราว์เซอร์

## Compatibility

คง Scheduler, Orchestrator, Approval Flow, CLI, QA mode และกฎรับงานเดิม ไม่เปลี่ยน schema หรือ Agent Prompt การเริ่มรอบใหม่ยังต้องมี requirement.md ตาม startProjectRun แม้ปิด BA ส่วนรอบที่กำลังทำงานยังติดตามได้เมื่อ Requirement เปลี่ยน

## Performance & Token Usage

Readiness ใช้ TypeScript และ metadata โดยไม่มี LLM Call ใช้ polling เดิมที่ 700 ms สำหรับสถานะรอบงาน ขอ Readiness เมื่อ signature เปลี่ยน และตรวจซ้ำทุก 20 วินาทีเมื่อ tab เปิดอยู่เพื่อรองรับการแก้ไฟล์ภายนอก ใช้ timer เดียวและไม่เปิด polling แยกสำหรับ Canvas

ข้อจำกัดด้านประสิทธิภาพคือการอ่านประวัติ run และ baseline ในแต่ละ Snapshot อาจมีต้นทุนเมื่อมีประวัติจำนวนมาก ยังไม่มีผลวัดโหลดกับโปรเจกต์ขนาดใหญ่

## Issues, Assumptions & Decisions

- ใช้รอบที่กำลังทำงานหรือรอบล่าสุดเป็นหลักฐาน Execution โดยอ้างอิง Project ID และ revision จาก run snapshot ไม่สรุปความสำเร็จของ Task จากชื่อไฟล์อย่างเดียว
- หลักฐานราย Task สำหรับ database, unit และ security ยังขึ้นกับข้อมูลที่ Handoff บันทึกจริง ถ้าขาดหลักฐาน ระบบอาจแสดง Blocked แม้ Stage เสร็จแล้ว ยังไม่ได้ตรวจผลจากรอบ Agent จริง
- เมื่อมีเพียง launch reservation จะแสดง active run โดยไม่กำหนดสถานะ queued ให้ทุก Task
- เลือกช่วงตรวจไฟล์ภายนอก 20 วินาที และใช้ข้อความสถานะเดิมร่วมกับ Tooltip เพื่อรักษาพื้นที่แสดงผล
- การตรวจ OpenAPI ยังคงเป็น validation เบื้องต้นตาม Phase 1

## Phase 3 Readiness

**NOT READY** — ควรยืนยัน Visual Regression และ browser interaction บนโปรเจกต์ทดสอบที่มี baseline รวมทั้งตรวจหลักฐาน Handoff จริงและกรณี refresh ระหว่างสลับโปรเจกต์ก่อนอนุมัติ Phase 3

หยุดที่ Phase 2 และรออนุมัติก่อนเริ่ม Run Guard
