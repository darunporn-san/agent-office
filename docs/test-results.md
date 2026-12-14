# Test Results — Phase 1–2

วันที่ทดสอบ: 2026-12-14
Claude Code CLI: 2.1.341
Node.js: v26.13.0
OS: Windows 11 Pro

## 1. CLI Capabilities Verified

ตรวจสอบจาก `claude --version` และ `claude --help` ของ CLI ที่ติดตั้งจริง

| Requirement | CLI support |
|---|---|
| Non-interactive execution | `-p` / `--print` |
| Fixed model | `--model <alias>` |
| Structured JSON output | `--output-format json`, `--json-schema <schema>` |
| Session แยกต่อ execution | `--session-id <uuid>` |
| จำกัด tool | `--tools`, `--allowedTools`, `--disallowedTools` |
| Permission ไม่ bypass | `--permission-mode dontAsk`, `--permission-prompts none` |
| ลด project/plugin/hook ภายนอก | `--safe-mode` |
| โหลด role/shared rules | `--append-system-prompt` |
| อ่าน usage จริง | JSON result: `session_id`, `duration_ms`, `usage`, `modelUsage`, `total_cost_usd`, `permission_denials` |

ข้อจำกัดที่พบจาก probe:

- `--setting-sources project` ทำให้ CLI ขึ้น `Not logged in` เพราะตัด auth source ออก
- `--bare` บังคับ API key จึงไม่เหมาะกับ OAuth session
- `--safe-mode` ปิด custom `--agents` ด้วย จึงโหลด shared rules + role instructions ผ่าน `--append-system-prompt` แทน
- `--json-schema` ต้องส่ง JSON content ไม่ใช่ path

## 2. Unit / Integration Tests

คำสั่ง:

```powershell
npm run agent:test
```

ผลลัพธ์: **30 tests, 30 pass, 0 fail**

กลุ่มที่ทดสอบ:

- `handoff-validator.test.ts`: schema validation, identity mismatch, path traversal, status rules, additionalProperties
- `paths-config.test.ts`: run id validation, runs root isolation, fixed model map, disabled team config
- `runner.test.ts`: safety flags, no bypass/fallback model, real usage parsing, missing usage = null, probe output
- `context-builder.test.ts`: BA/SA role-specific context, shared rules + role instructions loaded, no repo content, requirement delta
- `workflow-engine.test.ts`: BA/SA-only execution, disabled agent ไม่ถูก execute, external artifact, artifact reuse ไม่เรียก LLM ซ้ำ, requirement delta

## 3. Type-check / Build

```powershell
npm run orchestrator:build   # pass
npx tsc --noEmit             # pass
npm run build                # pass (รันหลังหยุด dev server)
```

## 4. Real BA → SA Smoke Test

คำสั่ง:

```powershell
npm run agent:run -- --run smoke-ba-sa-2 --requirement ../shopping-cart-requirement.md --agents ba,sa --stop-after sa
```

ผลลัพธ์จริง:

| รายการ | ผล |
|---|---|
| BA | completed, model haiku, exit 0 |
| SA | completed, model sonnet, exit 0 |
| BA session | `a551df36-bd07-498a-a9dc-2f8d6a072aec` |
| SA session | `40478ed7-306c-41b1-a81c-b30cfd54560d` |
| Executions | 2 |
| Input tokens | 12 |
| Output tokens | 32,223 |
| Cache read tokens | 6,944 |
| Cache creation tokens | 18,537 |
| Total cost (CLI reported) | $0.2853652 |
| Permission denials | 0 |
| Backend/Frontend/Reviewer/Tester | skipped (ยังไม่อยู่ในขอบเขต Phase 1–2) |

Artifacts ที่สร้างจริง:

```text
agent-runs/smoke-ba-sa-2/
  .agent-office/
    state.json
    context/ba-ba.json
    context/sa-sa.json
    context/ba-ba.input-hash
    context/sa-sa.input-hash
    handoffs/ba-ba.json
    handoffs/sa-sa.json
    artifacts/requirements.json
    artifacts/architecture.json
    artifacts/implementation-plan.json
    artifacts/openapi.yaml
    executions.jsonl
    usage.json
    workflow-result.json
```

ตรวจสอบแล้ว:

- `requirements.json`, `architecture.json`, `implementation-plan.json`, `openapi.yaml` ผ่าน handoff validation
- BA และ SA ใช้คนละ session id
- token/cost มาจาก CLI JSON จริง ไม่ใช่ตัวเลขสมมติ
- state.json อัปเดตผ่าน `scripts/agent-state.mjs` เดิม

## 5. Artifact Reuse Test

รันซ้ำด้วย input เดิม:

- ไม่เกิด CLI call เพิ่ม
- BA/SA แสดงสถานะ `reuse artifact เดิม (ไม่เรียก LLM)`
- เมื่อใช้ `--force` จึงเรียก CLI ใหม่

## 6. Dashboard Regression / Browser Verification

ตรวจสอบด้วย headless Edge ผ่าน Chrome DevTools Protocol:

- เปิดหน้าเว็บ 9 วินาที: `/api/run` call = 0
- Team Status แสดง enabled agents และ model
- ปุ่มเดิมครบ: Follow Run, Resume All, Approve, Reset, + New Agent
- Tokens Used แสดง `—` เมื่อยังไม่มีข้อมูล (ไม่ใช้เลขปลอม)
- กด Follow Run แล้วจึงเริ่มเรียก `/api/run` และ `/api/run/<runId>`
- แสดง Live Run, stage `01-ba`, `02-sa`, token จริง 57,716 และค่าใช้จ่ายจริงจาก usage.json
- Approval flow เดิมยังทำงานผ่าน `/api/run/<runId>/approval`

## 7. Disabled Agent Test

ทดสอบผ่าน fake runner + team config ชั่วคราว:

- BA disabled → ไม่มี CLI invocation
- ไม่มี external artifact → SA ถูก block พร้อมเหตุผล
- มี approved external artifact → SA รันต่อได้โดยไม่เรียก BA

## 8. Remaining Issues

- Execute จริงเฉพาะ BA/SA ตามขอบเขตที่อนุมัติ; role อื่นมี definitions/contracts แล้วแต่ยังไม่รันจริง
- Requirement version control เต็มรูปแบบ (preserve versions/impact analysis/re-run เฉพาะ affected tasks) ยังไม่ implement — ตอนนี้รองรับ delta input และ reuse ตาม input hash
- ยังไม่มี Git ใน workspace จึงไม่มี Git diff จริง; ใช้ changed-files manifest แทนเมื่อ phase เขียนโค้ดมาถึง
- Token budget เป็น warning target ไม่ใช่ hard limit ตามเอกสาร
- `orchestrator:build` สร้าง `orchestrator/dist` ซึ่งอยู่ใน `.gitignore` แล้ว
- Smoke test มีค่าใช้จ่ายจริง ~$0.285 ตามที่ CLI รายงาน