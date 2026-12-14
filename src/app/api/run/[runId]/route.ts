import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { RUN_ID_PATTERN, runDir, stateFile } from "@/lib/runner";
import { readRunUsage } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REVIEW_LIMIT = 6000;

async function readText(file: string, limit: number): Promise<string> {
  try {
    const text = await readFile(file, "utf8");
    return text.length > limit ? `${text.slice(0, limit)}\n… (ตัดทอน)` : text;
  } catch {
    return "";
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!RUN_ID_PATTERN.test(runId)) {
    return NextResponse.json({ error: "invalid run id" }, { status: 400 });
  }

  const file = stateFile(runId);
  try {
    const [raw, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    const state = JSON.parse(raw);
    const docs = path.join(runDir(runId), "docs");
    const review = state.awaitingApproval
      ? {
          architecture: await readText(path.join(docs, "architecture.md"), REVIEW_LIMIT),
          openapi: await readText(path.join(docs, "openapi.yaml"), REVIEW_LIMIT),
        }
      : undefined;

    const usage = await readRunUsage(runId);

    return NextResponse.json({ runId, state, updatedAt: info.mtimeMs, review, usage });
  } catch {
    return NextResponse.json({ runId, state: null });
  }
}