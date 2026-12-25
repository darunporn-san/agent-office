export const SOL_MODEL = "gpt-6.2-sol";
export const CHATGPT_SOL = "chatgpt:gpt-6.2-sol";
export type AgentModel = typeof CHATGPT_SOL;

export const agents = {
  ba: CHATGPT_SOL,
  sa: CHATGPT_SOL,
  "ux-ui": CHATGPT_SOL,
  backend: CHATGPT_SOL,
  frontend: CHATGPT_SOL,
  devops: CHATGPT_SOL,
  reviewer: CHATGPT_SOL,
  tester: CHATGPT_SOL,
} as const satisfies Record<string, AgentModel>;

type AgentKey = keyof typeof agents;

export const reasoningEffort: Record<AgentKey, "low" | "medium"> = {
  ba: "low",
  sa: "medium",
  "ux-ui": "low",
  backend: "medium",
  frontend: "medium",
  devops: "low",
  reviewer: "medium",
  tester: "low",
};

export function modelLabel(role: AgentKey) {
  return `GPT-6.2 Sol · ${reasoningEffort[role] === "low" ? "Light" : "Medium"}`;
}

const roleKeys: Record<string, AgentKey> = {
  BA: "ba",
  SA: "sa",
  "UX/UI": "ux-ui",
  Backend: "backend",
  Frontend: "frontend",
  DevOps: "devops",
  Reviewer: "reviewer",
  Tester: "tester",
};

export function modelForRole(role: string): AgentModel | undefined {
  const key = roleKeys[role];
  return key ? agents[key] : undefined;
}

export const BA_MODELS = {
  [CHATGPT_SOL]: modelLabel("ba"),
  [SOL_MODEL]: "GPT-6.2 Sol (API)",
  "gpt-6.2-astra": "GPT-6.2 Astra (API)",
} as const;
export type BaModel = keyof typeof BA_MODELS;

export function isBaModel(value: unknown): value is BaModel {
  return typeof value === "string" && Object.hasOwn(BA_MODELS, value);
}
