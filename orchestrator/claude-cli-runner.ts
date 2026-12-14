import { spawn } from "node:child_process";
import type { AgentRunRequest, AgentRunResult, CliResult, Handoff } from "./types.ts";
import { validateHandoff } from "./handoff-validator.ts";
import { SCHEMA_FILE } from "./paths.ts";
import { readFile } from "node:fs/promises";

const DEFAULT_PERMISSION_MODE = "dontAsk";

const HOST_MANAGED_ENV = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
  "CLAUDE_CODE_USE_GATEWAY",
  "CLAUDE_CODE_HOST_AUTH_ENV_VAR",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SIMPLE",
  "AI_AGENT",
];

export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of HOST_MANAGED_ENV) delete env[key];
  return env;
}

export function cliArgs(request: AgentRunRequest, schemaJson?: string): string[] {
  if (schemaJson === undefined) {
    throw new Error("cliArgs requires schemaJson (inline schema content)");
  }
  const args = [
    "-p",
    "--model",
    request.model,
    "--output-format",
    "json",
    "--json-schema",
    schemaJson,
    "--session-id",
    request.sessionId,
    "--permission-mode",
    DEFAULT_PERMISSION_MODE,
    "--permission-prompts",
    "none",
    "--tools",
    request.tools ?? "",
    "--disallowedTools",
    "Agent,Task,WebFetch,WebSearch",
    // safe-mode ปิด hooks/CLAUDE.md/plugins/custom agents แต่ยังคง OAuth
    // หมายเหตุ: safe-mode ปิด --agents ด้วย จึงโหลด role/shared rules ผ่าน
    // --append-system-prompt แทน (ตรวจสอบด้วย probe บน CLI 2.1.341 แล้ว)
    "--safe-mode",
  ];
  const systemPrompt = request.systemPrompt?.trim();
  if (systemPrompt) {
    args.push("--append-system-prompt", systemPrompt);
  }
  if (request.tools) {
    args.push("--allowedTools", request.tools);
  }
  return args;
}

export function parseCliResult(raw: unknown): CliResult {
  const record = (raw ?? {}) as Record<string, unknown>;
  const usageRecord = record.usage as Record<string, unknown> | undefined;
  const numeric = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const usage = usageRecord
    ? {
        inputTokens: numeric(usageRecord.input_tokens),
        outputTokens: numeric(usageRecord.output_tokens),
        cacheReadInputTokens: numeric(usageRecord.cache_read_input_tokens),
        cacheCreationInputTokens: numeric(usageRecord.cache_creation_input_tokens),
      }
    : null;
  const denials = Array.isArray(record.permission_denials) ? record.permission_denials : [];
  return {
    sessionId: typeof record.session_id === "string" ? record.session_id : null,
    durationMs: numeric(record.duration_ms),
    isError: record.is_error === true,
    resultText: typeof record.result === "string" ? record.result : "",
    structuredOutput: record.structured_output,
    usage,
    totalCostUsd: numeric(record.total_cost_usd),
    permissionDenials: denials,
    raw,
  };
}

export interface RunOptions {
  signal?: AbortSignal;
  onLog?: (line: string) => void;
  claudePath?: string;
  spawnFn?: typeof spawn;
}

export async function runClaudeCli(
  request: AgentRunRequest,
  options: RunOptions = {},
): Promise<AgentRunResult> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const schemaJson = await readFile(SCHEMA_FILE, "utf8");
  const schema = JSON.parse(schemaJson) as Record<string, unknown>;
  const cliSchema = { ...schema };
  delete cliSchema.$schema;
  const spawnImpl = options.spawnFn ?? spawn;
  const args = cliArgs(request, JSON.stringify(cliSchema));
  const claude = options.claudePath ?? "claude";

  return new Promise<AgentRunResult>((resolve) => {
    const child = spawnImpl(claude, args, {
      cwd: request.runDir,
      env: childEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const finish = (result: AgentRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const onAbort = () => {
      cancelled = true;
      child.kill("SIGTERM");
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!settled) child.kill("SIGKILL");
      }, 5000);
    }, request.timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      options.onLog?.(String(chunk).trim());
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      finish({
        request,
        exitCode: null,
        status: "failed",
        cli: null,
        handoff: null,
        validationErrors: [],
        startedAt,
        finishedAt: new Date().toISOString(),
        error: error.message,
      });
    });
    child.on("close", (code) => {
      const durationMs = Date.now() - started;
      if (timedOut || cancelled) {
        finish({
          request,
          exitCode: code,
          status: timedOut ? "timeout" : "cancelled",
          cli: null,
          handoff: null,
          validationErrors: [],
          startedAt,
          finishedAt: new Date().toISOString(),
          error: timedOut ? `timeout after ${request.timeoutMs}ms` : "cancelled",
        });
        return;
      }

      let parsed: unknown = null;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        finish({
          request,
          exitCode: code,
          status: "failed",
          cli: null,
          handoff: null,
          validationErrors: [],
          startedAt,
          finishedAt: new Date().toISOString(),
          error: `parse JSON output failed: ${stderr.slice(0, 500) || stdout.slice(0, 500)}`,
        });
        return;
      }

      const cli = parseCliResult(parsed);
      const output = cli.structuredOutput;
      const validationErrors =
        output === undefined
          ? ["structured_output missing"]
          : validateHandoff(output, schema, {
              runId: request.runId,
              taskId: request.taskId,
              role: request.role,
              runDir: request.runDir,
            });

      finish({
        request,
        exitCode: code,
        status:
          code === 0 && !cli.isError && validationErrors.length === 0 ? "completed" : "failed",
        cli,
        handoff: validationErrors.length === 0 ? (output as Handoff) : null,
        validationErrors,
        startedAt,
        finishedAt: new Date().toISOString(),
        error:
          code === 0 && !cli.isError
            ? undefined
            : cli.resultText || stderr.slice(0, 500) || `exit ${code}`,
      });
    });

    child.stdin.write(request.prompt);
    child.stdin.end();
  });
}