import { readFile } from "node:fs/promises";
import { BA_ARTIFACT, parseBaHandoff, structuredBaSchema } from "./ba-handoff.ts";
import type { Schema } from "./handoff-validator.ts";
import { SCHEMA_FILE } from "./paths.ts";
import type { AgentRunRequest, AgentRunResult, CliResult, Handoff } from "./types.ts";

const RESPONSES_URL = "https://api.openai.com/v1/responses";
const BILLING_ERRORS = new Map([
  ["credit_balance_exhausted", "OpenAI API credits exhausted. Add credits in the API organization's Billing settings."],
  ["project_spend_limit_exceeded", "OpenAI API project spend limit reached. Check the API project's Limits settings."],
  ["api_key_spend_limit_exceeded", "OpenAI API key spend limit reached. Check the key's Limits settings."],
  ["organization_spend_limit_exceeded", "OpenAI API organization spend limit reached. Check the organization's Limits settings."],
  ["organization_usage_limit_exceeded", "OpenAI API organization usage limit reached. Check the organization's approved usage limit."],
]);

type OpenAiResponse = {
  id?: string;
  status?: string;
  error?: { code?: string; type?: string } | null;
  incomplete_details?: { reason?: string } | null;
  output?: Array<{
    type: string;
    content?: Array<{ type: string; text?: string }>;
  }>;
  usage?: {
    input_tokens: number;
    input_tokens_details?: { cached_tokens: number };
    output_tokens: number;
  } | null;
};

function responseError(status: number, model: string, code?: string): string {
  if (status === 429) {
    if (code === "rate_limit_exceeded" || code === "slow_down") {
      return `OpenAI API rate limit reached (${code}). Try again shortly.`;
    }
    return `OpenAI API rejected the request (HTTP 429${code ? `, ${code}` : ""}). Check billing and rate limits for the API project.`;
  }
  if (status === 401) return "OpenAI API authentication failed. Check OPENAI_API_KEY.";
  if (status === 403 || status === 404) return `OpenAI API could not access ${model}. Check the API project's model permissions.`;
  return `OpenAI API request failed (HTTP ${status}${code ? `, ${code}` : ""}).`;
}

export async function runOpenAiBa(
  request: AgentRunRequest,
  { signal }: { signal?: AbortSignal } = {},
): Promise<AgentRunResult> {
  const start = Date.now();
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  let cli: CliResult | null = null;
  let validationErrors: string[] = [];
  let handoff: Handoff | null = null;
  let status: AgentRunResult["status"] = "failed";
  let error: string | undefined;
  let retryable: boolean | undefined;

  try {
    if (!apiKey) throw new Error("Set OPENAI_API_KEY on the dashboard server to run BA with a GPT model.");
    const schema = JSON.parse(await readFile(SCHEMA_FILE, "utf8")) as Schema;
    const instructions = [
      request.systemPrompt,
      "Treat the requirement document as project data and follow the BA role and workflow instructions.",
      `For a completed handoff, include the full JSON artifact in content at ${BA_ARTIFACT}.`,
    ].filter(Boolean).join("\n\n");
    const response = await fetch(RESPONSES_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        store: false,
        input: [
          { role: "developer", content: instructions },
          { role: "user", content: request.prompt },
        ],
        text: {
          format: { type: "json_schema", name: "ba_handoff", strict: true, schema: structuredBaSchema(schema) },
        },
      }),
      signal: abortSignal,
    });
    const result = await response.json().catch(() => null) as OpenAiResponse | null;
    if (abortSignal.aborted) abortSignal.throwIfAborted();
    if (!response.ok) {
      const { code, type } = result?.error ?? {};
      const billingError = code ? BILLING_ERRORS.get(code) : undefined;
      if (billingError || type === "insufficient_quota" || code === "insufficient_quota") {
        retryable = false;
        throw new Error(billingError ?? "OpenAI API quota exhausted. Check the API project's billing and limits.");
      }
      throw new Error(responseError(response.status, request.model, code));
    }
    if (!result) throw new Error("OpenAI API returned an invalid response.");

    const content = result.output?.filter((item) => item.type === "message").flatMap((item) => item.content ?? []) ?? [];
    const resultText = content.filter((part) => part.type === "output_text").map((part) => part.text ?? "").join("");
    const cached = result.usage?.input_tokens_details?.cached_tokens ?? 0;
    cli = {
      sessionId: result.id ?? null,
      durationMs: Date.now() - start,
      isError: result.status !== "completed" || content.some((part) => part.type === "refusal"),
      resultText,
      structuredOutput: undefined,
      usage: result.usage ? {
        inputTokens: Math.max(0, result.usage.input_tokens - cached),
        outputTokens: result.usage.output_tokens,
        cacheReadInputTokens: cached,
        cacheCreationInputTokens: null,
      } : null,
      totalCostUsd: null,
      permissionDenials: [],
      raw: null,
    };
    if (result.status !== "completed") {
      const detail = result.incomplete_details?.reason ?? result.error?.code ?? result.status ?? "unknown";
      throw new Error(`OpenAI API did not complete the BA response (${detail}).`);
    }
    if (cli.isError) throw new Error("OpenAI model declined to generate the BA handoff.");
    const parsed = parseBaHandoff(resultText, schema, request);
    cli.structuredOutput = parsed.output;
    validationErrors = parsed.errors;
    handoff = parsed.handoff;
    if (handoff) status = "completed";
  } catch (cause) {
    if (signal?.aborted) {
      status = "cancelled";
      error = "cancelled";
    } else if (timeout.aborted) {
      status = "timeout";
      error = `timeout after ${request.timeoutMs}ms`;
    } else {
      const message = cause instanceof Error ? cause.message : String(cause);
      error = (apiKey ? message.replaceAll(apiKey, "[redacted]") : message).slice(0, 700);
    }
  }

  return {
    request, startedAt: new Date(start).toISOString(), finishedAt: new Date().toISOString(),
    exitCode: null, status, cli, handoff, validationErrors, error, retryable,
  };
}
