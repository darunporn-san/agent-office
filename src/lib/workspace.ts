import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  REQUIREMENT_FILE,
  REQUIREMENT_MAX_BYTES,
  type PathInspection,
  type RequirementInfo,
} from "@/data/projects";
import { findProjectByPath } from "./projects-repo";

const run = promisify(execFile);

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function projectsBaseDir(): string {
  return process.env.AGENT_PROJECTS_DIR
    ? path.resolve(process.env.AGENT_PROJECTS_DIR)
    : path.join(os.homedir(), "agent-office-projects");
}

export function resolveUserPath(raw: string): string {
  const value = raw.trim();
  if (!value) throw new WorkspaceError("path is required", 400);
  if (value.includes("\0")) throw new WorkspaceError("path contains invalid characters", 400);
  const expanded = value === "~" || value.startsWith("~/") || value.startsWith("~\\")
    ? path.join(os.homedir(), value.slice(1))
    : value;
  if (!path.isAbsolute(expanded)) {
    throw new WorkspaceError("path must be absolute (for example C:\\Projects\\my-app or ~/my-app)", 400);
  }
  return path.resolve(expanded);
}

async function gitExecutable() {
  if (process.platform === "win32") {
    const installed = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "cmd", "git.exe");
    if (await access(installed).then(() => true, () => false)) return installed;
  }
  return "git";
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run(await gitExecutable(), ["-C", cwd, ...args], { timeout: 8000, windowsHide: true });
    return stdout.trim();
    } catch {
    return null;
  }
}

export async function isGitAvailable(): Promise<boolean> {
  try {
    await run(await gitExecutable(), ["--version"], { timeout: 5000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export async function inspectPath(raw: string): Promise<PathInspection> {
  const resolved = resolveUserPath(raw);
  const gitAvailable = await isGitAvailable();
  const result: PathInspection = {
    resolved,
    exists: false,
    isDirectory: false,
    isGit: false,
    gitRoot: null,
    branch: null,
    entryCount: 0,
    hasRequirement: false,
    gitAvailable,
    usedBy: findProjectByPath(resolved)?.name ?? null,
    error: null,
  };

  let info;
  try {
    info = await stat(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") {
      return result;
    }
    result.error = `cannot read this path (${(error as NodeJS.ErrnoException).code ?? "unknown error"})`;
    return result;
  }

  result.exists = true;
  result.isDirectory = info.isDirectory();
  if (!result.isDirectory) {
    result.error = "this path is a file, not a folder";
    return result;
  }

  try {
    const entries = await readdir(resolved);
    result.entryCount = entries.length;
    result.hasRequirement = entries.includes(REQUIREMENT_FILE);
  } catch (error) {
    result.error = `cannot read this folder (${(error as NodeJS.ErrnoException).code ?? "unknown error"})`;
    return result;
  }

  if (gitAvailable) {
    const root = await git(resolved, ["rev-parse", "--show-toplevel"]);
    if (root) {
      result.isGit = true;
      result.gitRoot = path.resolve(root);
      result.branch = (await git(resolved, ["symbolic-ref", "--short", "HEAD"])) || null;
    } else if (await access(path.join(resolved, ".git")).then(() => true, () => false)) {
      result.error = "พบ .git แต่ Git อ่าน Repository ไม่ได้ กรุณาตรวจสอบสิทธิ์โฟลเดอร์";
    }
  }
  return result;
}

export interface CreateWorkspaceInput {
  path: string;
  initGit: boolean;
  requirement?: { content: string; replace: boolean } | null;
}

export interface WorkspaceResult {
  path: string;
  isGit: boolean;
  branch: string | null;
  requirementFile: string | null;
}

export function validateRequirementContent(content: unknown): string {
  if (typeof content !== "string") throw new WorkspaceError("requirement content must be text", 400);
  if (!content.trim()) throw new WorkspaceError("requirement is empty", 400);
  if (content.includes("\0")) throw new WorkspaceError("requirement must be a text file", 400);
  if (Buffer.byteLength(content, "utf8") > REQUIREMENT_MAX_BYTES) {
    throw new WorkspaceError(`requirement is larger than ${REQUIREMENT_MAX_BYTES / 1000} KB`, 413);
  }
  return content;
}

export async function initializeGit(target: string) {
  try {
    await run(await gitExecutable(), ["-C", target, "init"], { timeout: 15000, windowsHide: true });
  } catch (error) {
    throw new WorkspaceError(`git init failed: ${(error as Error).message}`, 500);
  }
  return { isGit: true, branch: (await git(target, ["symbolic-ref", "--short", "HEAD"])) || null };
}

export async function prepareWorkspace(input: CreateWorkspaceInput): Promise<WorkspaceResult> {
  const inspection = await inspectPath(input.path);
  if (inspection.error) throw new WorkspaceError(inspection.error, 400);
  if (inspection.exists && !inspection.isDirectory) throw new WorkspaceError("this path is a file, not a folder", 400);
  if (inspection.usedBy) throw new WorkspaceError(`this folder is already used by project “${inspection.usedBy}”`, 409);

  const wantsGit = input.initGit && !inspection.isGit;
  if (wantsGit && !inspection.gitAvailable) throw new WorkspaceError("git is not installed or not on PATH", 400);

  let requirement: string | null = null;
  if (input.requirement) {
    requirement = validateRequirementContent(input.requirement.content);
    if (inspection.hasRequirement && !input.requirement.replace) {
      throw new WorkspaceError(
        `${REQUIREMENT_FILE} already exists in this folder — confirm replacing it or leave the requirement empty`,
        409,
      );
    }
  }

  const target = inspection.resolved;
  if (!inspection.exists) await mkdir(target, { recursive: true });

  let isGit = inspection.isGit;
  let branch = inspection.branch;
  if (wantsGit) {
    ({ isGit, branch } = await initializeGit(target));
  }

  let requirementFile: string | null = inspection.hasRequirement ? REQUIREMENT_FILE : null;
  if (requirement !== null) {
    await writeFile(path.join(target, REQUIREMENT_FILE), requirement, "utf8");
    requirementFile = REQUIREMENT_FILE;
  }

  return { path: target, isGit, branch, requirementFile };
}

export async function writeRequirement(projectPath: string, content: string): Promise<void> {
  try {
    const info = await stat(projectPath);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new WorkspaceError("project folder was not found on this machine", 409);
  }
  const text = validateRequirementContent(content);
  const draft = path.join(projectPath, `.requirement-${randomUUID()}.tmp`);
  try {
    await writeFile(draft, text, { encoding: "utf8", flag: "wx" });
    await rename(draft, path.join(projectPath, REQUIREMENT_FILE));
  } finally {
    await unlink(draft).catch(() => {});
  }
}

export async function readRequirement(projectPath: string): Promise<RequirementInfo> {
  const file = path.join(projectPath, REQUIREMENT_FILE);
  try {
    const [info, text] = await Promise.all([stat(file), readFile(file, "utf8")]);
    return {
      exists: true,
      file: REQUIREMENT_FILE,
      bytes: info.size,
      lines: text.split(/\r?\n/).length,
      updatedAt: info.mtimeMs,
      preview: text,
    };
  } catch {
    return { exists: false, file: REQUIREMENT_FILE, bytes: 0, lines: 0, updatedAt: null, preview: "" };
  }
}
