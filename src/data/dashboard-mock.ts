// Demo data for the panels that are not wired to a real run yet.

export const project = {
  name: "Shopping Cart",
  description: "E-commerce shopping cart system",
  repository: "github.com/my-agent-office/shopping-cart",
  techStack: ["TypeScript", "Next.js", "React", "PostgreSQL"],
  executionMode: "Multi-Agent (Auto)",
};

export const requirements = [
  { id: "REQ-001", name: "Shopping Cart (MVP)", version: "v3.0", status: "done", updated: "14:20:11" },
  { id: "REQ-002", name: "Coupon Flow", version: "v2.1", status: "working", updated: "14:37:02" },
  { id: "REQ-003", name: "Checkout Improvement", version: "v1.2", status: "todo", updated: "14:41:50" },
] as const;

export const requirementVersions = [
  { version: "v3.0", label: "Latest", meta: "20.8 (rev)", date: "2026-12-10 14:20" },
  { version: "v2.0", label: "", meta: "", date: "2026-12-08 10:15" },
  { version: "v1.0", label: "", meta: "", date: "2026-12-01 09:30" },
];

export const requirementDiff = {
  added: 3,
  modified: 2,
  removed: 1,
  lines: [
    { kind: "added", text: "รองรับ Coupon หลายใบ (v3.0)" },
    { kind: "modified", text: "เปลี่ยน API response ของ Cart" },
    { kind: "removed", text: "ยกเลิกฟีเจอร์ Wishlist ในหน้า Cart" },
  ],
} as const;

export const impactItems = [
  { area: "Cart API", level: "High" },
  { area: "Checkout UI", level: "Medium" },
  { area: "Coupon service", level: "High" },
  { area: "Order history", level: "Low" },
];

export const versionHistory = [
  { time: "2026-12-10 14:20", text: "BA อัปเดต requirement เป็น v3.0" },
  { time: "2026-12-08 10:15", text: "เพิ่ม Coupon Flow (v2.0)" },
  { time: "2026-12-01 09:30", text: "สร้าง requirement แรก (v1.0)" },
];

export const artifacts = [
  { file: "requirements.md", kind: "MD", desc: "ความต้องการระบบ (v3.0)", updated: "14:20:11", size: "8.4 KB" },
  { file: "architecture.md", kind: "MD", desc: "สถาปัตยกรรมระบบ (v2.0)", updated: "14:38:16", size: "12.7 KB" },
  { file: "openapi.yaml", kind: "YAML", desc: "API Specification (v2)", updated: "14:41:22", size: "24.3 KB" },
  { file: "test-report.md", kind: "MD", desc: "ผลการทดสอบ (รอบล่าสุด)", updated: "14:43:07", size: "16.9 KB" },
];

export const tasks = {
  todo: ["Implement order history", "Add payment gateway (Mock)", "Improve error handling"],
  inProgress: ["Coupon validation & apply", "Checkout API integration"],
  done: ["Shopping cart CRUD (MVP)", "Cart UI (React)", "API: /cart (GET, POST, PUT, DELETE)"],
  doneMore: 2,
};

export const testSummary = { pass: 18, fail: 2, retry: "1/3" };

export const chatAgents = ["All Agents", "Frontend", "Reviewer", "Tester"];

export const chatSeed = [
  { from: "agent", name: "Lumen", text: "API v2 field discountAmount ต้องแสดงผลอย่างไรหรือ?", time: "14:41" },
  { from: "user", name: "You", text: "ให้ใช้ field discount.total แทน และตาม business rule v3.0 ครับ", time: "14:41" },
] as const;

export const knowledgeTree = [
  { label: "Knowledge Base", count: "", depth: 0 },
  { label: "API", count: "38", depth: 1 },
  { label: "Architecture", count: "12", depth: 1 },
  { label: "Business Rules", count: "19", depth: 1 },
  { label: "Decisions", count: "8", depth: 1 },
  { label: "References", count: "27", depth: 1 },
];

export const knowledgeTabs: Record<string, string[]> = {
  Overview: [
    "รองรับ Coupon หลายใบ (v3.0)",
    "คำนวณส่วนลดจากยอดก่อนภาษี",
    "เงื่อนไขขั้นต่ำ: ยอดตั้งแต่ ≥ 500 บาท",
  ],
  Architecture: ["Next.js App Router + REST API", "PostgreSQL สำหรับ cart / order", "Stateless checkout service"],
  "API Specs": ["GET /cart", "POST /cart/items", "PUT /cart/items/:id", "DELETE /cart/items/:id"],
  "Business Rules": ["จำนวนสินค้า ≥ 1 และไม่เกินสต็อก", "สินค้าซ้ำให้รวมจำนวน ไม่สร้างรายการใหม่"],
  Decisions: ["ใช้ discount.total แทน discountAmount", "ตัดสต็อกตอน Checkout เท่านั้น"],
  Files: ["requirements.md", "architecture.md", "openapi.yaml"],
};

export const testLoop = [
  { label: "Generate Test", state: "done" },
  { label: "Run Test", state: "done" },
  { label: "Detect Issue", state: "failed" },
  { label: "Auto Fix", state: "done" },
  { label: "Re-test", state: "done" },
] as const;

export const testResults = [
  { name: "Unit Test", done: 42, total: 42, pass: true },
  { name: "API Test", done: 18, total: 18, pass: true },
  { name: "E2E (Playwright)", done: 16, total: 17, pass: false },
];

export const gitChanges = [
  { file: "src/cart/Cart.tsx", flag: "M" },
  { file: "src/cart/CartItem.tsx", flag: "M" },
  { file: "src/api/cart.ts", flag: "A" },
  { file: "tests/cart.spec.ts", flag: "M" },
];

export const gitDiff = {
  file: "src/cart/Cart.tsx",
  removed: "const discount = 0;",
  added: "const discount = resp.discount.total;",
};
