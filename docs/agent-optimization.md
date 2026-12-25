# MY AGENT OFFICE — Context Engineering & Structured Handoff

ปรับปรุงระบบ Agent ปัจจุบันให้รองรับ Context Engineering และ Structured Handoff โดยเน้นลด Token Usage ลดการทำงานซ้ำ และรักษาคุณภาพของงาน

## 1. Fixed Model Configuration

กำหนด Model ประจำตำแหน่งดังนี้:

- Manager: TypeScript Orchestrator (No LLM)
- GPT-6.2 Sol Light (low): BA, UX/UI, Tester, DevOps
- GPT-6.2 Sol Medium: SA, Backend, Frontend, Reviewer

ห้ามสลับ Model อัตโนมัติ

## 2. Shared Agent Rules

สร้างกฎกลางสำหรับทุก Agent:

- อ่านเฉพาะ Context ที่จำเป็นต่อ Task
- ไม่ Scan Repository ทั้งหมดโดยไม่จำเป็น
- ไม่ส่ง Full Conversation History ระหว่าง Agent
- ไม่ทำงานซ้ำกับ Agent ตำแหน่งอื่น
- Reuse Approved Artifacts และ Project Knowledge
- ไม่สร้าง Requirement หรือ API Field ขึ้นเอง
- เมื่อ Requirement เปลี่ยน ให้วิเคราะห์เฉพาะ Delta และ Dependencies ที่ได้รับผลกระทบ
- ส่ง Output แบบ Structured JSON
- ไม่ส่ง Source Code หรือ Log ทั้งหมดใน Handoff
- หยุดเมื่อ Task สำเร็จหรือพบ Critical Blocker
- ห้ามรายงานผล Test หรือ Token Usage ที่ไม่ได้เกิดขึ้นจริง

## 3. Role-specific Context Engineering

### BA — Business Analyst

Input:
- Current Requirement
- Relevant Business Rules
- User Clarifications
- Requirement Delta

Responsibilities:
- User Stories
- Business Rules
- Acceptance Criteria
- Edge Cases
- Open Questions
- Requirement Changes

Restrictions:
- ไม่ Scan Source Code
- ไม่ออกแบบ Architecture
- ไม่ออกแบบ API หรือ Database
- ไม่วิเคราะห์ Requirement เดิมซ้ำ

Output:
- requirements.json

### SA — Solution Architect

Input:
- Approved BA Output
- Relevant Architecture
- API Specification
- Relevant Database Schema
- Technical Decisions

Responsibilities:
- Architecture Changes
- Affected Modules
- API Contracts
- Database Changes
- Implementation Tasks
- Task Dependencies
- Technical Risks

Restrictions:
- ไม่วิเคราะห์ Requirement ซ้ำกับ BA
- ไม่อ่าน Repository ทั้งหมด
- ไม่เขียน Application Code
- ไม่ Redesign ส่วนที่ไม่ได้รับผลกระทบ

Output:
- architecture.json
- openapi.yaml (only when necessary)
- implementation-plan.json

### UX/UI Designer

Input:
- Relevant User Stories
- Acceptance Criteria
- Existing Design System
- Figma or UI Reference
- Relevant API Fields

Responsibilities:
- User Flow
- Screen Specifications
- Component Specifications
- UI States
- Responsive Design
- Accessibility

Restrictions:
- Preserve Master Design
- ไม่เปลี่ยน Design System โดยไม่ได้รับอนุมัติ
- ไม่อ่าน Backend Code โดยไม่จำเป็น
- ไม่สร้าง API Field เอง

Output:
- design-spec.json

### Backend Developer

Input:
- Assigned Backend Task
- Relevant Acceptance Criteria
- API Contract
- Relevant Architecture
- Database Schema

Responsibilities:
- Implement API
- Business Logic
- Validation
- Error Handling
- Database Changes
- Unit and Integration Tests

Restrictions:
- ไม่แก้ไขไฟล์นอก Task Scope
- ไม่เปลี่ยน API Contract โดยไม่ได้รับอนุมัติ
- ไม่อ่าน Full BA/SA History
- ไม่แก้ Production Data

Output:
- Source Code
- backend-result.json
- Git Diff Reference

### Frontend Developer

Input:
- Assigned Frontend Task
- Acceptance Criteria
- UI Specification
- API Specification
- Existing Frontend Standards
- Relevant Tracking Specification

Responsibilities:
- Implement UI
- API Integration
- Loading, Error, Empty, Success States
- Responsive Design
- Analytics Events when required
- Frontend Tests

Restrictions:
- Reuse Existing Components
- Preserve Existing Architecture
- ไม่อ่าน Backend Code โดยไม่จำเป็น
- ไม่สร้าง API Endpoint หรือ Response Field เอง
- รองรับ Frontend Only Mode
- ไม่เรียก Backend Agent หากถูก Disabled
- ไม่เปลี่ยน UI ที่ไม่เกี่ยวข้อง

Output:
- Source Code
- frontend-result.json
- Git Diff Reference

### Reviewer

Input:
- Git Diff
- Changed Files
- Acceptance Criteria
- Architecture and API Contracts
- Developer Handoff

Responsibilities:
- Code Quality
- Functional Correctness
- Security
- Regression Risk
- Contract Compliance
- Missing Test Coverage

Restrictions:
- Review Git Diff First
- ไม่ Scan Repository ทั้งหมด
- ไม่ Rewrite Code โดยไม่จำเป็น
- ทุก Finding ต้องมี Evidence และ File Reference

Output:
- review-report.json

Verdict:
- approved
- changes_required
- blocked

### Tester

Input:
- Acceptance Criteria
- Test Scope
- API Contract
- Existing Test Suites
- Developer Handoff
- Review Findings

Responsibilities:
- Generate Test Cases
- Execute Unit, Integration, API and E2E Tests
- Playwright Testing
- Regression Testing
- Bug Reporting
- Re-test Fixes

Restrictions:
- ไม่แก้ Application Code
- ไม่เปลี่ยน Expected Result เพื่อให้ Test ผ่าน
- ไม่ Fabricate Test Results
- แยก PASS, FAIL, BLOCKED, SKIPPED และ NOT_RUN
- เก็บ Screenshot, Trace และ Logs เป็น Artifact Reference

Output:
- test-report.json
- bug-report.json (when necessary)

### DevOps

Input:
- Approved Release
- Target Git Commit
- Build Configuration
- Test Report
- Review Verdict
- Deployment Approval

Responsibilities:
- Build
- CI/CD
- Deployment
- Smoke Test
- Health Check
- Rollback Preparation

Restrictions:
- ไม่อ่าน Full Requirement โดยไม่จำเป็น
- ไม่แก้ Application Business Logic
- ไม่ Deploy Production โดยไม่มี Human Approval

Output:
- deployment-report.json

### Current Workflow Map and Execution Rules

The registry in `src/data/workflow.ts` and `src/data/qa.ts` defines 37 tasks across eight roles. Configure Team controls role selection. The server applies its execution policy and the canvas controls each task.

| Role | Agent | Tasks |
|---|---|---:|
| BA | Atlas | 2 |
| SA | Nova | 3 |
| UX/UI | Pixel | 2 |
| Backend | Forge | 3 |
| Frontend | Lumen | 3 |
| DevOps | Relay | 2 |
| Reviewer | Sage | 2 |
| Tester | Scout | 20 |

#### Cross-role workflow

| Task | Depends on |
|---|---|
| Requirement Analysis (`analysis`) → Acceptance Criteria (`criteria`) | `analysis` → `criteria` |
| System Design (`system`) | `criteria` |
| Database Design (`database`) / API Contract (`contract`) | `system` |
| User Flow (`flow`) → UI Design (`design`) | `criteria` → `flow` |
| API Development (`api`) / Database Implementation (`db`) | `contract` / `database` |
| Backend Unit Testing (`backend-unit`) | `api` + `db` |
| UI Development (`ui`) | `design` |
| API Integration (`integration`) | `ui` + `contract` |
| Frontend Unit Testing (`frontend-unit`) | `ui` + `integration` |
| Code Review (`review`) / Security Review (`security`) | `backend-unit` + `frontend-unit` |
| Environment Setup (`environment`) → CI/CD (`ci`) | `system` → `environment` |

#### Tester task dependencies

| Stage | Depends on |
|---|---|
| Requirement Review (`requirement-review`), Test Plan (`test-plan`), Functional Test Cases (`functional-test-cases`) | `criteria` |
| API Test Cases (`api-test-cases`) | `contract` |
| UI Test Cases (`ui-test-cases`) | `design` |
| Integration Test Cases (`integration-test-cases`) | `contract` |
| E2E Test Cases (`e2e-test-cases`) | `flow` + `design` |
| Automation Test Prep (`automation-test-prep`) | `functional-test-cases` |
| Functional Testing (`functional-test`) | `functional-test-cases.json` + testable build |
| API Testing (`api-test`) | `api-test-cases` + `api` |
| UI Testing (`ui-test`) | `ui-test-cases` + `ui` |
| Integration Testing (`integration-test`) | `integration-test-cases.json` + integrated components |
| E2E Testing (`e2e-test`) | `e2e-test-cases.json` + integrated build |
| Accessibility Testing (`accessibility-test`), Visual Regression (`visual-regression-test`) | `ui` |
| Performance Testing (`performance-test`) | `criteria` |
| Analytics Testing (`analytics-test`) | Tracking spec + target build |
| Retest (`retest`) | Bug fix + bug ID + original test case |
| Regression Testing (`regression`) | Regression scope + target build |
| Test Report (`test-report`) | All QA execution/completion results: `api-test`, `ui-test`, `integration-test`, `accessibility-test`, `visual-regression-test`, `performance-test`, `analytics-test`, `functional-test`, `e2e-test`, `regression`, and `retest` |

Test Report aggregates statuses and evidence from enabled and in-scope QA execution tasks. UI Testing and API Testing are direct report dependencies; Retest is a separate follow-up task, not the only path for their results to reach the report.
The Orchestrator builds this report deterministically from QA artifacts without invoking the Tester model; missing evidence remains `BLOCKED`.

#### Default QA task sets

| QA mode | Enabled by default |
|---|---|
| Full Stack | Basic planning + API + UI + Integration + Functional + E2E + Automation Prep + Regression + Test Report |
| API Only | Basic planning + API + Integration + Regression + Test Report |
| Frontend Only | Basic planning + UI + Functional + E2E + Regression + Test Report |
| QA Only | Same task set as Full Stack; allows testing an existing target without a development Agent |

Retest, Performance Testing, and Analytics Testing are opt-in. Retest can use an approved fix from an existing application.

#### Scope, execution, and display

- For Dashboard runs, Configure Team selects any of the eight roles. The run snapshot uses that selection. CLI-only runs use the CLI role list and its execution settings.
- Reviewer is optional for all Tester tasks. When enabled, Review provides additional readiness evidence. When disabled, Tester uses the developer handoff or approved inputs for the current requirement version.
- Backend and Frontend can supply `targetBuild`, `testableBuild`, `integratedComponents` and `integratedBuild`. API and UI testing require their own cases and readiness evidence (`apiReady` or `uiReady`). Supply only flags supported by actual results.
- QA Only supports an existing target without developers. Provide Target Build, Environment, Target URL and the required approved inputs. Missing inputs block the affected task. An absent Reviewer never counts as a test pass.
- “View All” keeps the full task graph visible and uses Locked, Off, Blocked, Running, Done, Failed, and Ready states to show availability. “Only Enabled Agents” filters to enabled Agents and omits Blocked tasks; in-scope Off tasks for enabled Agents remain visible so they can be toggled back on. Filtering preserves saved task positions.
- The Test Report node remains visible in View All when out of scope, but is Blocked and non-interactive until its QA scope is available.

## 4. Standard Structured Handoff

ทุก Agent ต้องส่งผลลัพธ์ตาม Common Schema:

- projectId
- requirementId
- requirementVersion
- runId
- taskId
- agent
- status
- summary
- artifacts
- changedFiles
- acceptanceCriteria
- blockers
- openQuestions
- nextActions

รองรับ Status:

- completed
- failed
- blocked
- needs_clarification
- changes_required
- skipped
- cancelled

ตรวจสอบ Output ด้วย Zod หรือ JSON Schema ก่อนส่งต่อไปยัง Agent ตัวถัดไป

## 5. Context Builder

สร้าง Context Builder ที่สามารถ:

- เลือก Context ตาม Agent Role
- โหลดเฉพาะ Relevant Artifacts
- โหลดเฉพาะ Relevant Project Knowledge
- ไม่ส่ง Full Conversation History
- ไม่ส่ง Entire Repository
- รองรับ Requirement Delta
- รองรับ External API Specification
- รองรับ Dynamic Team Configuration
- รองรับการ Skip Agent ที่ Disabled

หาก Agent ถูก Disabled ให้ใช้ Approved External Artifacts แทน เมื่อมีข้อมูลเพียงพอ

หากข้อมูลไม่เพียงพอ ให้แจ้ง Blocker แทนการเปิด Agent เองโดยอัตโนมัติ

## 6. Default Token Budget

กำหนดเป็น Warning Target ต่อ Model Call ไม่ใช่ Hard Limit:

| Agent | Input Target | Output Target | Max Retry |
|---|---:|---:|---:|
| BA | 6000 | 2000 | 1 |
| SA | 10000 | 3000 | 1 |
| UX/UI | 8000 | 3000 | 1 |
| Backend | 20000 | 4000 | 2 |
| Frontend | 20000 | 4000 | 2 |
| Reviewer | 12000 | 2000 | 1 |
| Tester | 12000 | 3000 | 2 |
| DevOps | 8000 | 2000 | 1 |

ห้ามตัด Requirement สำคัญออกเพื่อให้ตรง Budget โดยไม่แจ้งผู้ใช้

## 7. Requirement Version Control

เมื่อได้รับ Requirement Version ใหม่:

- Preserve Previous Versions
- Compare Added, Modified and Removed Requirements
- Perform Impact Analysis
- Reuse Unchanged Artifacts
- Generate Only Affected Tasks
- Re-run Only Necessary Agents
- Preserve Previous Run History
- Require Approval before applying changes to an active run

## 8. Implementation Requirements

ตรวจสอบ Existing Codebase ก่อนเริ่มแก้ไข

สร้างหรือปรับปรุงไฟล์ตามความเหมาะสม:

- .claude/agents/ba.md
- .claude/agents/sa.md
- .claude/agents/ux-ui.md
- .claude/agents/backend.md
- .claude/agents/frontend.md
- .claude/agents/reviewer.md
- .claude/agents/tester.md
- .claude/agents/devops.md
- agent-config/shared-rules.md
- agent-config/models.json
- agent-config/token-budgets.json
- schemas/agent-handoff.schema.json
- orchestrator/context-builder.ts
- orchestrator/handoff-validator.ts
- orchestrator/agent-runner.ts
- orchestrator/token-monitor.ts

Reuse existing files and architecture where possible.

## 9. Important Constraints

- Preserve the current MY AGENT OFFICE UI.
- Do not redesign the dashboard.
- Preserve existing project data.
- Preserve existing workflows.
- Preserve Claude Code integration.
- Team Status must show only enabled agents.
- Disabled agents must not be executed.
- Isolate project workspaces.
- Enforce permissions in the execution layer.
- Record actual token usage.
- Do not invent unsupported Claude Code configuration options.
- Ensure shared rules are actually loaded into every agent's context.

## 10. Execution Plan

1. Inspect existing architecture and agent definitions.
2. Identify current context and token usage problems.
3. Present an implementation plan and affected files.
4. Wait for approval before implementation.
5. Implement shared rules and role-specific instructions.
6. Implement Context Builder.
7. Implement Structured Handoff and validation.
8. Integrate with existing workflow execution.
9. Test project isolation and disabled-agent behavior.
10. Compare token usage and output quality before and after optimization.

Do not create duplicate systems if equivalent functionality already exists.
