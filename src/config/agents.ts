export type AgentModel = "haiku" | "sonnet" | "opus";

export const agents = {
  ba: "haiku",
  sa: "sonnet",
  "ux-ui": "sonnet",
  backend: "sonnet",
  frontend: "sonnet",
  devops: "sonnet",
  reviewer: "sonnet",
  tester: "sonnet",
} as const satisfies Record<string, AgentModel>;

type AgentKey = keyof typeof agents;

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

export const SOL_MODEL = "gpt-6.2-sol";
export const CHATGPT_SOL = "chatgpt:gpt-6.2-sol";

export const BA_MODELS = {
  [agents.ba]: "Claude Haiku",
  [CHATGPT_SOL]: "GPT-6.2 Sol (ChatGPT)",
  [SOL_MODEL]: "GPT-6.2 Sol (API)",
  "gpt-6.2-astra": "GPT-6.2 Astra (API)",
} as const;
export type BaModel = keyof typeof BA_MODELS;

export function isBaModel(value: unknown): value is BaModel {
  return typeof value === "string" && Object.hasOwn(BA_MODELS, value);
}
