import { readFile } from "node:fs/promises";
import path from "node:path";
import { runDir } from "./runner";

export interface UsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadInputTokens: number;
  totalCacheCreationInputTokens: number;
  totalCostUsd: number | null;
  executions: number;
  perAgent: Record<string, { input: number; output: number; costUsd: number | null; executions: number }>;
  updatedAt: string;
}

export async function readRunUsage(runId: string): Promise<UsageSummary | null> {
  try {
    const raw = await readFile(
      path.join(runDir(runId), ".agent-office", "usage.json"),
      "utf8",
    );
    return JSON.parse(raw) as UsageSummary;
  } catch {
    return null;
  }
}