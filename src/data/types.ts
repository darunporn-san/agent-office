export type AgentStatus = "working" | "idle" | "completed" | "error";

export interface Agent {
  id: string;
  name: string;
  role: string;
  status: AgentStatus;
  task: string;
  color: string;
}

export interface Activity {
  id: number;
  agent: string;
  message: string;
  duration?: string;
  time: string;
  tone: "info" | "success" | "warning" | "error";
}

export interface TeamMember {
  role: string;
  name: string;
  model: string;
  color: string;
  enabled: boolean;
}