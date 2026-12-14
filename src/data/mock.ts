import type { Agent, AgentStatus, Activity } from "./types";

export type { AgentStatus, Activity };

export const agents: Agent[] = [
  { id: "atlas", name: "Atlas", role: "BA", status: "completed", task: "วางแผนและแบ่งงานเสร็จแล้ว", color: "#60a5fa" },
  { id: "nova", name: "Nova", role: "SA", status: "working", task: "กำลังวิเคราะห์ข้อมูล", color: "#a78bfa" },
  { id: "pixel", name: "Pixel", role: "UX/UI", status: "working", task: "กำลังออกแบบหน้าจอ", color: "#f472b6" },
  { id: "forge", name: "Forge", role: "Backend", status: "idle", task: "รอข้อมูลจาก Pixel", color: "#fbbf24" },
  { id: "lumen", name: "Lumen", role: "Frontend", status: "working", task: "กำลังสร้าง UI", color: "#34d399" },
  { id: "relay", name: "Relay", role: "DevOps", status: "idle", task: "รอการอนุมัติ", color: "#22d3ee" },
  { id: "sage", name: "Sage", role: "Reviewer", status: "completed", task: "สรุปรายงานเรียบร้อย", color: "#fb923c" },
  { id: "scout", name: "Scout", role: "Tester", status: "working", task: "กำลังตรวจสอบงาน 3 รายการ", color: "#a3e635" },
];

export const workflow = [
  { name: "Requirement", owner: "BA", done: true },
  { name: "Architecture", owner: "SA", done: true },
  { name: "Development", owner: "UX/UI + Backend + Frontend", done: false, active: true },
  { name: "Code Review", owner: "Reviewer", done: false },
  { name: "Testing", owner: "Tester", done: false },
  { name: "Human Approval", owner: "You", done: false },
  { name: "Deployment", owner: "DevOps", done: false },
];

export const activities: Activity[] = [
  { id: 1, agent: "Pixel", message: "กำลังออกแบบหน้าจอให้เลือก 3 แบบ", time: "เมื่อสักครู่", tone: "info" },
  { id: 2, agent: "Lumen", message: "สร้างส่วนแสดงผลหน้าแรกแล้ว", time: "1 นาทีที่แล้ว", tone: "success" },
  { id: 3, agent: "Scout", message: "พบประเด็นที่ต้องแก้ในงาน #2", time: "2 นาทีที่แล้ว", tone: "warning" },
  { id: 4, agent: "Nova", message: "วิเคราะห์ข้อมูลครบ 10 รายการ", time: "3 นาทีที่แล้ว", tone: "success" },
  { id: 5, agent: "Relay", message: "รอการอนุมัติก่อนส่งต่องาน", time: "5 นาทีที่แล้ว", tone: "info" },
];

export const stats = {
  total: agents.length,
  working: agents.filter((agent) => agent.status === "working").length,
  completed: agents.filter((agent) => agent.status === "completed").length,
  idle: agents.filter((agent) => agent.status === "idle").length,
};

export type { Agent };