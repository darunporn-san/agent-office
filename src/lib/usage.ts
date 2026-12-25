import { readFile } from "node:fs/promises";
import path from "node:path";
import { runDir } from "./runner";

import { readExecutions, summarizeUsage, type UsageSummary } from "../../orchestrator/token-monitor";
export type { UsageSummary };

export async function readRunUsage(runId: string): Promise<UsageSummary | null> {
  try {
    const raw = await readFile(
      path.join(runDir(runId), ".agent-office", "usage.json"),
      "utf8",
    );
    const summary = JSON.parse(raw) as UsageSummary;
    if (summary.totalCacheReadInputTokens + summary.totalCacheCreationInputTokens > 0 &&
        Object.values(summary.perAgent).some(agent => agent.cacheRead === undefined)) {
      const records = await readExecutions(runDir(runId));
      if (records.length) return summarizeUsage(records);
    }
    return summary;
  } catch {
    return null;
  }
}
