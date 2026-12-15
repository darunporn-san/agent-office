import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import type { RunState } from "@/data/run";
import { rejectNonLocal } from "@/lib/local-request";
import { baOutputLinks, findBaOutput, hasCompletedBa, runMatchesProject } from "@/lib/project-runs";
import { getProject } from "@/lib/projects-repo";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN, renderRequirementsMarkdown } from "@/lib/requirements-markdown";
import { RUN_ID_PATTERN, isJsonRequest, runDir, stateFile } from "@/lib/runner";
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

export async function GET(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!RUN_ID_PATTERN.test(runId)) {
    return NextResponse.json({ error: "invalid run id" }, { status: 400 });
  }

  const query = new URL(request.url).searchParams;
  const projectId = query.get("projectId");
  const artifact = query.get("artifact");
  const wantsBaOutput = artifact === BA_REQUIREMENTS_JSON || artifact === BA_REQUIREMENTS_MARKDOWN;
  if (wantsBaOutput && projectId === null) {
    return NextResponse.json({ error: "projectId is required for run output" }, { status: 400 });
  }
  const project = projectId === null ? null : getProject(projectId);
  if (projectId !== null && !project) {
    return NextResponse.json({ error: "project not found" }, { status: 404 });
  }

  const file = stateFile(runId);
  try {
    const [raw, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    const state = JSON.parse(raw) as RunState;
    if (project && !(await runMatchesProject(runId, state, project))) {
      return NextResponse.json({ error: "run not found in this project" }, { status: 404 });
    }

    const baCompleted = project && hasCompletedBa(state);
    const markdownFile = baCompleted && artifact !== BA_REQUIREMENTS_JSON
      ? await findBaOutput(runId, BA_REQUIREMENTS_MARKDOWN)
      : null;
    const jsonFile = baCompleted && !markdownFile ? await findBaOutput(runId, BA_REQUIREMENTS_JSON) : null;
    if (wantsBaOutput) {
      const source = markdownFile ?? jsonFile;
      if (!source) return NextResponse.json({ error: "BA output not found" }, { status: 404 });
      const content = await readFile(source, "utf8");
      const wantsMarkdown = artifact === BA_REQUIREMENTS_MARKDOWN;
      const output = wantsMarkdown && !markdownFile ? renderRequirementsMarkdown(content) : content;
      if (output === null) return NextResponse.json({ error: "BA output could not be converted to Markdown" }, { status: 422 });
      const download = query.get("download") === "1";
      const headers = new Headers({
        "Content-Type": wantsMarkdown
          ? (download ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8")
          : "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (download) headers.set("Content-Disposition", `attachment; filename="${artifact}"`);
      return new NextResponse(output, { headers });
    }
    const baOutput = (markdownFile || jsonFile) && project ? baOutputLinks(runId, project.id) : undefined;
    const docs = path.join(runDir(runId), "docs");
    const review = state.awaitingApproval
      ? {
          architecture: await readText(path.join(docs, "architecture.md"), REVIEW_LIMIT),
          openapi: await readText(path.join(docs, "openapi.yaml"), REVIEW_LIMIT),
        }
      : undefined;

    const usage = await readRunUsage(runId);

    return NextResponse.json({ runId, state, updatedAt: info.mtimeMs, review, usage, baOutput });
  } catch {
    if (project) return NextResponse.json({ error: "could not read project run" }, { status: 404 });
    return NextResponse.json({ runId, state: null });
  }
}

export async function POST(request: Request, context: { params: Promise<{ runId: string }> }) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }
  const query = new URL(request.url).searchParams;
  if (query.get("artifact") !== BA_REQUIREMENTS_MARKDOWN || query.get("download") !== "1") {
    return NextResponse.json({ error: "a Markdown download is required" }, { status: 400 });
  }

  const output = await GET(request, context);
  if (!output.ok) return output;

  try {
    const markdown = await output.text();
    const downloads = path.join(os.homedir(), "Downloads");
    await mkdir(downloads, { recursive: true });
    const filename = path.parse(BA_REQUIREMENTS_MARKDOWN);
    for (let index = 0; ; index += 1) {
      const file = index === 0 ? BA_REQUIREMENTS_MARKDOWN : `${filename.name} (${index})${filename.ext}`;
      const target = path.join(downloads, file);
      try {
        await writeFile(target, markdown, { encoding: "utf8", flag: "wx" });
        return NextResponse.json({ file });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (await readFile(target, "utf8").catch(() => null) === markdown) {
          return NextResponse.json({ file });
        }
      }
    }
  } catch {
    return NextResponse.json({ error: "บันทึกไฟล์ลงโฟลเดอร์ Downloads ไม่ได้" }, { status: 500 });
  }
}
