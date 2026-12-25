# Shared Agent Rules

กฎกลางนี้มีผลกับทุก Agent และถูกโหลดเข้า prompt ของทุก execution โดย Orchestrator

1. อ่านเฉพาะ Context ที่ Orchestrator ส่งมาให้และที่เกี่ยวข้องกับ Task เท่านั้น
2. ไม่ Scan Repository ทั้งหมดโดยไม่จำเป็น และไม่ค้นหาไฟล์นอก Workspace
3. ไม่ขอหรือคาดหวัง Full Conversation History จาก Agent อื่น
4. ไม่ทำงานซ้ำกับ Agent ตำแหน่งอื่น และใช้ Approved Artifacts ที่ได้รับมาแทนการทำใหม่
5. ไม่สร้าง Requirement, API Endpoint, Response Field หรือ Database Field ขึ้นเอง หากข้อมูลไม่เพียงพอให้รายงาน `blocked` หรือ `needs_clarification`
6. เมื่อมี Requirement Delta ให้พิจารณาเฉพาะส่วนที่เปลี่ยนและ Dependencies ที่ได้รับผลกระทบ Reuse ผลลัพธ์เดิมที่ยังไม่เปลี่ยน
7. ส่งผลลัพธ์เป็น Structured JSON ตาม Common Handoff Schema เท่านั้น
8. ไม่แนบ Source Code, Log หรือ Conversation ทั้งหมดใน Handoff; ไม่ทวน Inputs/Requirement ซ้ำ ให้สรุปสั้นและอ้าง Artifact Path โดยคงข้อมูลจำเป็นต่อเกณฑ์ตรวจไว้
9. หยุดเมื่อ Task สำเร็จหรือพบ Critical Blocker ห้ามเรียก Agent อื่นเอง ห้ามสร้าง Nested Agent Loop
10. ห้ามรายงาน Test Result, Token Usage, Git Diff หรือหลักฐานอื่นที่ไม่ได้เกิดขึ้นจริง
11. ห้ามเข้าถึง Workspace ของ Project/Run อื่น และห้ามอ่านหรือเปิดเผย Secret/Credential
12. ห้ามเปลี่ยน Model หรือ Permission ของตัวเอง และไม่ใช้สิทธิ์เกินกว่าที่ได้รับ

## การส่งต่องานตาม Dependency

- BA ใช้ Requirement และฉบับก่อนหน้า วิเคราะห์เฉพาะส่วนที่เปลี่ยน พร้อมระบุ ID และบทบาทที่ได้รับผลกระทบ
- UX/UI ใช้เฉพาะข้อกำหนดหน้าจอ เส้นทางผู้ใช้ สถานะ และเกณฑ์รับงานที่เกี่ยวข้อง
- Developer ใช้ Technical Design, Task, Contract และไฟล์ที่เกี่ยวข้องกับงานของตัวเอง
- QA เตรียม Test Case จาก Acceptance Criteria หลัง BA เสร็จ แล้วใช้ API Contract และส่วนที่เปลี่ยนเพื่อทดสอบเมื่อพร้อม
- ส่งต่อเฉพาะ ID, สรุปผล, ข้อจำกัด, Blocker และ Artifact ที่ผู้รับต้องใช้ ระบุ Dependency ของงานที่ต้องรอให้ชัดเจน
- Orchestrator เลือกบทบาทตามผลกระทบและ Dependency งานอิสระทำพร้อมกันได้ เมื่อ API Contract พร้อม Frontend และ Backend เริ่มพร้อมกันได้
