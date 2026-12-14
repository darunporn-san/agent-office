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