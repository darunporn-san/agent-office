import test from "node:test";
import assert from "node:assert/strict";
import { cliArgs, parseCliResult } from "../../orchestrator/claude-cli-runner.ts";
import { validateHandoff } from "../../orchestrator/handoff-validator.ts";
import { readFile } from "node:fs/promises";
import path from "node:path";

const schemaJson = JSON.stringify({
  type: "object",
  properties: { answer: { type: "string" } },
  required: ["answer"],
});

const request = {
  role: "ba" as const,
  stage: "01-ba",
  runId: "demo-test",
  runDir: path.resolve("../agent-runs/demo-test"),
  taskId: "ba-ba",
  prompt: "x",
  model: "haiku",
  tools: "",
  sessionId: "11111111-2222-3333-4444-555555555555",
  timeoutMs: 1000,
  attempt: 0,
};

test("cli args include safety flags and no bypass", () => {
  const args = cliArgs(request, schemaJson);
  const joined = args.join(" ");
  assert.ok(joined.includes("--permission-mode dontAsk"));
  assert.ok(joined.includes("--safe-mode"));
  assert.ok(!joined.includes("--setting-sources"));
  assert.ok(joined.includes("--output-format json"));
  assert.ok(!joined.includes("--dangerously-skip-permissions"));
  assert.ok(!joined.includes("--allow-dangerously-skip-permissions"));
  assert.ok(!joined.includes("--fallback-model"));
  const modelIndex = args.indexOf("--model");
  assert.equal(args[modelIndex + 1], "haiku");
});

test("write-capable roles get allowedTools; read-only roles do not", () => {
  const readOnly = cliArgs(request, schemaJson);
  assert.ok(!readOnly.includes("--allowedTools"));

  const writer = cliArgs({ ...request, role: "backend", tools: "Read,Edit,Write" }, schemaJson);
  const index = writer.indexOf("--allowedTools");
  assert.ok(index >= 0);
  assert.equal(writer[index + 1], "Read,Edit,Write");
});

test("parseCliResult reads usage, session, cost", () => {
  const cli = parseCliResult({
    session_id: "abc",
    duration_ms: 1234,
    is_error: false,
    result: "{}",
    structured_output: { ok: true },
    usage: {
      input_tokens: 10,
      output_tokens: 20,
      cache_read_input_tokens: 3,
      cache_creation_input_tokens: 4,
    },
    total_cost_usd: 0.0123,
    permission_denials: [],
  });
  assert.equal(cli.sessionId, "abc");
  assert.equal(cli.durationMs, 1234);
  assert.equal(cli.usage?.inputTokens, 10);
  assert.equal(cli.usage?.outputTokens, 20);
  assert.equal(cli.usage?.cacheReadInputTokens, 3);
  assert.equal(cli.usage?.cacheCreationInputTokens, 4);
  assert.equal(cli.totalCostUsd, 0.0123);
  assert.deepEqual(cli.structuredOutput, { ok: true });
});

test("parseCliResult treats missing usage as null, not zero", () => {
  const cli = parseCliResult({ is_error: false, result: "x" });
  assert.equal(cli.usage, null);
  assert.equal(cli.totalCostUsd, null);
});

test("real probe output parses structured_output", async () => {
  const probe = JSON.parse(
    await readFile(
      path.resolve("../.scratch/claude-probe/schema-output.json"),
      "utf8",
    ).catch(() => "null"),
  );
  if (!probe) return;
  const cli = parseCliResult(probe);
  assert.equal(cli.isError, false);
  assert.ok(cli.sessionId);
  assert.ok(cli.usage);
  assert.deepEqual(cli.structuredOutput, { answer: "PONG", items: ["a", "b"] });
});