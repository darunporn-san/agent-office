import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentRunResult } from "./types.ts";
import { officeDir } from "./paths.ts";

export interface UsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadInputTokens: number;
  totalCacheCreationInputTokens: number;
  totalCostUsd: number | null;
  executions: number;
  perAgent: Record<string, { input: number; output: number; cacheRead?: number; cacheCreate?: number; costUsd: number | null; executions: number }>;
  updatedAt: string;
}

export async function readExecutions(runDir: string): Promise<AgentRunResult[]> {
  try {
    const raw = await readFile(path.join(officeDir(runDir), "executions.jsonl"), "utf8");
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AgentRunResult);
  } catch {
    return [];
  }
}

export function summarizeUsage(records: AgentRunResult[]): UsageSummary {
  const summary: UsageSummary = {
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadInputTokens: 0,
    totalCacheCreationInputTokens: 0,
    totalCostUsd: 0,
    executions: 0,
    perAgent: {},
    updatedAt: new Date().toISOString(),
  };

  let sawCost = false;
  for (const record of records) {
    if (!record.cli?.usage) continue;
    const role = record.request.role;
    const usage = record.cli.usage;
    const input = usage.inputTokens ?? 0;
    const output = usage.outputTokens ?? 0;
    const cacheRead = usage.cacheReadInputTokens ?? 0;
    const cacheCreate = usage.cacheCreationInputTokens ?? 0;
    const cost = record.cli.totalCostUsd;
    if (cost !== null) {
      sawCost = true;
      summary.totalCostUsd = (summary.totalCostUsd ?? 0) + cost;
    }
    summary.totalInputTokens += input;
    summary.totalOutputTokens += output;
    summary.totalCacheReadInputTokens += cacheRead;
    summary.totalCacheCreationInputTokens += cacheCreate;
    summary.executions += 1;
    const agent = (summary.perAgent[role] ??= { input: 0, output: 0, costUsd: null, executions: 0 });
    agent.input += input;
    agent.output += output;
    agent.cacheRead = (agent.cacheRead ?? 0) + cacheRead;
    agent.cacheCreate = (agent.cacheCreate ?? 0) + cacheCreate;
    agent.executions += 1;
    if (cost !== null) agent.costUsd = (agent.costUsd ?? 0) + cost;
  }
  if (!sawCost) summary.totalCostUsd = null;
  return summary;
}

const writeChains = new Map<string, Promise<unknown>>();

export async function recordExecution(runDir: string, record: AgentRunResult): Promise<UsageSummary> {
  const dir = officeDir(runDir);
  const previous = writeChains.get(dir) ?? Promise.resolve();
  const next = previous.then(async () => {
    await appendFile(path.join(dir, "executions.jsonl"), `${JSON.stringify(record)}\n`, "utf8");
    const summary = summarizeUsage(await readExecutions(runDir));
    await writeFile(path.join(dir, "usage.json"), JSON.stringify(summary, null, 2), "utf8");
    return summary;
  });
  writeChains.set(dir, next.catch(() => undefined));
  return next;
}

export async function readUsage(runDir: string): Promise<UsageSummary | null> {
  try {
    const raw = await readFile(path.join(officeDir(runDir), "usage.json"), "utf8");
    return JSON.parse(raw) as UsageSummary;
  } catch {
    return null;
  }
}

export function budgetWarnings(
  role: string,
  usage: AgentRunResult["cli"],
  inputTarget: number,
  outputTarget: number,
): string[] {
  const warnings: string[] = [];
  if (!usage?.usage) return warnings;
  const input = (usage.usage.inputTokens ?? 0) + (usage.usage.cacheCreationInputTokens ?? 0);
  const output = usage.usage.outputTokens ?? 0;
  if (input > inputTarget) {
    warnings.push(`${role}: input ${input} เกิน warning target ${inputTarget}`);
  }
  if (output > outputTarget) {
    warnings.push(`${role}: output ${output} เกิน warning target ${outputTarget}`);
  }
  return warnings;
}
