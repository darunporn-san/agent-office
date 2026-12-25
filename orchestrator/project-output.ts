import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { agentDocumentsPath, PROJECT_DOCUMENTS_DIR } from "../src/data/projects.ts";
import { BA_REQUIREMENTS_MARKDOWN } from "../src/lib/requirements-markdown.ts";
import { artifactsDir } from "./paths.ts";
import type { Handoff, RoleKey } from "./types.ts";
import { qaById } from "../src/data/qa.ts";

const DOCUMENTS = new Set([
  "architecture.md", "architecture.json", "implementation-plan.json", "openapi.yaml",
  "design-spec.json", "review-report.json", "test-plan.json", "test-cases.json",
  "test-report.json", "regression-report.json", "bug-report.json", "deployment-report.json",
  "qa-summary.json", "environment.json", "ci-config.json",
]);
const PROTECTED_DIRECTORIES = new Set([".git", ".agent-office", ".agents", ".claude", ".codex", ".aws", "node_modules"]);

function relativeFile(input: string): string {
  const parts = input.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").split("/");
  if (parts.some((part) =>
    !part || part === "." || part === ".." || /[":<>|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
  )) {
    throw new Error(`พาธไฟล์ส่งมอบไม่ถูกต้อง: ${input}`);
  }
  return parts.join("/");
}

function pathKey(file: string): string {
  return process.platform === "win32" ? file.toLowerCase() : file;
}

function projectDestination(input: string, requirementName: string): string {
  const relative = relativeFile(input);
  const protectedPath = relative.split("/").some((part) => {
    const name = part.toLowerCase();
    return PROTECTED_DIRECTORIES.has(name) || (name.startsWith(".env") && name !== ".env.example");
  });
  if (protectedPath || pathKey(relative) === pathKey(requirementName)) {
    throw new Error(`ไฟล์ส่งมอบทับไฟล์ที่สงวนไว้: ${relative}`);
  }
  return relative;
}

async function readExistingFile(root: string, relative: string): Promise<{ bytes: Buffer; mode: number } | null> {
  let current = root;
  const parts = relative.split("/");
  try {
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      const info = await lstat(current);
      if (index === parts.length - 1 && info.isFile()) {
        return { bytes: await readFile(current), mode: info.mode & 0o777 };
      }
      if (index === parts.length - 1 || !info.isDirectory()) {
        throw new Error(`พาธไฟล์ส่งมอบไม่ใช่ไฟล์ปกติภายในโฟลเดอร์: ${relative}`);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return null;
}

type ProjectFile = {
  relative: string;
  target: string;
  before: Awaited<ReturnType<typeof readExistingFile>>;
  bytes: Buffer;
};

async function prepareReplacement(file: ProjectFile, bytes: Buffer): Promise<string> {
  const parent = path.dirname(file.target);
  await mkdir(parent, { recursive: true });
  if (path.relative(parent, await realpath(parent)) !== "") {
    throw new Error(`โฟลเดอร์ส่งมอบย้ายออกจากโปรเจกต์: ${file.relative}`);
  }
  const temporary = path.join(parent, `.agent-output-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: "wx", mode: file.before?.mode });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") await unlink(temporary).catch(() => {});
    throw error;
  }
  return temporary;
}

function sameBytes(
  first: Awaited<ReturnType<typeof readExistingFile>>,
  second: Awaited<ReturnType<typeof readExistingFile>>,
): boolean {
  return first && second ? first.mode === second.mode && first.bytes.equals(second.bytes) : first === second;
}

async function replaceProjectFiles(root: string, files: ProjectFile[]): Promise<void> {
  const staged: Array<{ file: ProjectFile; temporary: string }> = [];
  const applied: ProjectFile[] = [];
  try {
    for (const file of files) {
      if (file.before?.bytes.equals(file.bytes)) continue;
      staged.push({ file, temporary: await prepareReplacement(file, file.bytes) });
    }
    for (const { file, temporary } of staged) {
      if (!sameBytes(file.before, await readExistingFile(root, file.relative))) {
        throw new Error(`ไฟล์ในโปรเจกต์ถูกแก้ระหว่างบันทึก: ${file.relative}`);
      }
      await rename(temporary, file.target);
      applied.push(file);
    }
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const file of applied.reverse()) {
      try {
        const current = await readExistingFile(root, file.relative);
        if (!current?.bytes.equals(file.bytes)) throw new Error(`ไฟล์ถูกแก้ระหว่างคืนค่า: ${file.relative}`);
        if (file.before) {
          const backup = await prepareReplacement(file, file.before.bytes);
          try {
            await rename(backup, file.target);
          } finally {
            await unlink(backup).catch(() => {});
          }
        } else {
          await unlink(file.target);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length) {
      throw new Error(`บันทึกไม่สำเร็จและคืนค่าไฟล์บางรายการไม่ได้: ${String(error)}`, {
        cause: new AggregateError(rollbackErrors),
      });
    }
    throw error;
  } finally {
    await Promise.all(staged.map(({ temporary }) => unlink(temporary).catch(() => {})));
  }
}

export async function publishProjectOutputs(
  projectDir: string,
  requirementPath: string,
  runDir: string,
  handoffs: Handoff[],
  canWriteCode: (role: RoleKey) => boolean,
): Promise<string[]> {
  const root = await realpath(projectDir);
  const requirement = await realpath(requirementPath);
  if (path.relative(root, path.dirname(requirement)) !== "") {
    throw new Error("โฟลเดอร์ส่งมอบต้องเป็นโฟลเดอร์โปรเจกต์ของ requirement");
  }
  const sourceRoot = await realpath(runDir);
  const destinations = new Map<string, { relative: string; source: string; content?: string }>();
  const addFile = (destination: string, source: string, content?: string) => {
    const relative = projectDestination(destination, path.basename(requirement));
    destinations.set(pathKey(relative), { relative, source: relativeFile(source), content });
  };

  const documentsPrefix = `${PROJECT_DOCUMENTS_DIR}/`;
  for (const handoff of handoffs) {
    if (handoff.status !== "completed") continue;
    const folder = agentDocumentsPath(handoff.agent);
    const documentPath = (relative: string) => relative.startsWith(`${folder}/`)
      ? relative
      : `${folder}/${relative.slice(documentsPrefix.length)}`;
    if (handoff.agent === "ba") {
      addFile(`${folder}/${BA_REQUIREMENTS_MARKDOWN}`, path.relative(runDir, path.join(artifactsDir(runDir), BA_REQUIREMENTS_MARKDOWN)));
    }
    for (const artifact of handoff.artifacts) {
      const relative = relativeFile(artifact.path);
      const filename = path.posix.basename(relative);
      if (handoff.agent === "ba" && filename === BA_REQUIREMENTS_MARKDOWN) continue;
      if (handoff.agent === "tester" && qaById.has(handoff.taskId) && relative.startsWith(".agent-office/artifacts/qa/")) {
        addFile(`${folder}/${filename}`, relative, artifact.content);
      } else if (relative.startsWith(documentsPrefix)) {
        addFile(documentPath(relative), relative, artifact.content);
      } else if (DOCUMENTS.has(filename)) {
        addFile(`${folder}/${filename}`, relative, artifact.content);
      }
    }
    if (canWriteCode(handoff.agent)) {
      for (const change of handoff.changedFiles) {
        if (change.changeType === "added" || change.changeType === "modified" || change.changeType === "renamed") {
          const relative = relativeFile(change.path);
          const destination = relative.startsWith(documentsPrefix) ? documentPath(relative) : relative;
          if (!destinations.has(pathKey(destination)) || !relative.startsWith(documentsPrefix)) {
            addFile(destination, relative);
          }
        }
      }
    }
  }

  const files: ProjectFile[] = [];
  for (const { relative, source, content } of destinations.values()) {
    const bytes = content === undefined ? (await readExistingFile(sourceRoot, source))?.bytes : Buffer.from(content);
    if (!bytes) throw new Error(`ไม่พบไฟล์ส่งมอบในรอบงาน: ${source}`);
    files.push({
      relative,
      target: path.join(root, relative),
      before: await readExistingFile(root, relative),
      bytes,
    });
  }
  await replaceProjectFiles(root, files);
  return files.map((file) => file.relative);
}
