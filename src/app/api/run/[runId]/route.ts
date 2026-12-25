import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import type { RunState, RunSnapshot } from "@/data/run";
import { QA_TASKS } from "@/data/qa";
import { REQUIREMENT_RUN_SNAPSHOT, type RequirementRunSnapshot } from "@/data/projects";
import type { Handoff } from "../../../../../orchestrator/types";
import { rejectNonLocal } from "@/lib/local-request";
import { baOutputLinks, findBaOutput, hasCompletedBa, runMatchesProject } from "@/lib/project-runs";
import { getProject } from "@/lib/projects-repo";
import { BA_REQUIREMENTS_JSON, BA_REQUIREMENTS_MARKDOWN, renderRequirementsMarkdown } from "@/lib/requirements-markdown";
import { RUN_ID_PATTERN, isJsonRequest, stateFile } from "@/lib/runner";
import { readRunUsage } from "@/lib/usage";
import { requirementsPreview } from "@/lib/requirements-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    const office = path.dirname(file);
    const snapshot = await readFile(path.join(office, REQUIREMENT_RUN_SNAPSHOT), "utf8")
      .then((raw) => JSON.parse(raw) as RequirementRunSnapshot).catch(() => null);
    if (snapshot?.workflow) {
      state.workflow = { configVersion: snapshot.workflow.configVersion, disabled: snapshot.workflow.disabled };
    }
    const outputs: NonNullable<RunSnapshot["outputs"]> = [];
    const documents = [
      ...QA_TASKS.map(task => [task.id, task.id, "QA", task.outputArtifacts] as const),
      ["02-sa", "sa-sa", "SA", ["architecture.json", "implementation-plan.json", "openapi.yaml"]],
      ["01-ux-ui", "ux-ui-uxui", "UX/UI", ["design-spec.json"]],
      ["01-test-plan", "test-plan-tester", "QA", ["test-plan.json"]],
      ["04-test-cases", "test-cases-tester", "QA", ["test-cases.json"]],
      ["05-review", "review-reviewer", "Review", ["review-report.json"]],
      ["06-test", "test-tester", "QA", ["test-report.json", "bug-report.json"]],
      ["07-regression", "regression-tester", "QA", ["regression-report.json", "bug-report.json"]],
      ["08-report", "report-tester", "QA", ["qa-summary.json"]],
      ["03-devops", "devops-devops", "DevOps", ["environment.json", "ci-config.json"]],
    ] as const;
    if (project) for (const [stage, task, role, files] of documents) {
      const latest = state.stages?.findLast((entry) => entry.name === stage ||
        entry.name === stage + "-retry-1" || entry.name === stage + "-retry-2");
      if (!latest) continue;
      const retry = latest.name.slice(stage.length);
      const taskId = task.replace(/-(?=[^-]+$)/, retry + "-");
      const handoff = await readFile(path.join(office, "handoffs", taskId + ".json"), "utf8")
        .then((raw) => JSON.parse(raw) as Handoff).catch(() => null);
      for (const name of files) {
        const content = handoff?.artifacts?.find((item) => path.basename(item.path) === name)?.content;
        if (!content) continue;
        if (artifact === name && (!query.has("stage") || query.get("stage") === stage)) {
          return new NextResponse(content, { headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
          } });
        }
        const params = new URLSearchParams({ projectId: project.id, artifact: name, stage });
        outputs.push({ file: name, role, stage, url: "/api/run/" + runId + "?" + params });
      }
    }
    if (artifact && !wantsBaOutput) return NextResponse.json({ error: "artifact not found" }, { status: 404 });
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
      const preview = wantsMarkdown && !download && query.get("preview") === "1";
      const headers = new Headers({
        "Content-Type": wantsMarkdown
          ? (download ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8")
          : "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (preview) {
        let document = output;
        // Older runs flattened the embedded Markdown into one list item.
        if (markdownFile && /^# BA Requirements\s+## Requirements\.md\s+- # /i.test(output)) {
          const original = await findBaOutput(runId, BA_REQUIREMENTS_JSON);
          if (original) document = renderRequirementsMarkdown(await readFile(original, "utf8")) ?? output;
        }
        headers.set("Content-Type", "text/html; charset=utf-8");
        headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'");
        return new NextResponse(requirementsPreview(document, runId), { headers });
      }
      if (download) headers.set("Content-Disposition", `attachment; filename="${artifact}"`);
      return new NextResponse(output, { headers });
    }
    const usage = await readRunUsage(runId);

    const baOutput = project && (markdownFile || jsonFile) ? baOutputLinks(runId, project.id) : undefined;
    return NextResponse.json({ runId, state, updatedAt: info.mtimeMs, usage, baOutput, outputs });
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
