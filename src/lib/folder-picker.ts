import { spawn, type ChildProcess } from "node:child_process";
import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TITLE = "Choose the project folder (use Make New Folder to create one)";
const DIALOG_TIMEOUT_MS = 5 * 60_000;

// owner form ต้อง Show() และเป็น TopMost ไม่งั้น dialog จะโผล่หลังหน้าต่างเบราว์เซอร์ (Windows ไม่ให้โปรเซสเบื้องหลังแย่งโฟกัส)
const WINDOWS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show()
$owner.Activate()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = $env:AO_TITLE
$dialog.ShowNewFolderButton = $true
if ($env:AO_START -and (Test-Path -LiteralPath $env:AO_START -PathType Container)) { $dialog.SelectedPath = $env:AO_START }
$result = $dialog.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
`;

export class PickerUnavailableError extends Error {}

const globalForPicker = globalThis as unknown as { __agentOfficePicker?: ChildProcess | null };

async function nearestExistingDir(start: string | undefined, fallback: string): Promise<string> {
  let current = start && path.isAbsolute(start) ? path.resolve(start) : "";
  while (current) {
    try {
      if ((await stat(current)).isDirectory()) return current;
    } catch {
      // ลองโฟลเดอร์แม่ต่อ
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  try {
    if ((await stat(fallback)).isDirectory()) return fallback;
  } catch {
    // ใช้ home แทน
  }
  return os.homedir();
}

export function cancelPicker(): boolean {
  const child = globalForPicker.__agentOfficePicker;
  if (!child) return false;
  child.kill();
  globalForPicker.__agentOfficePicker = null;
  return true;
}

function commandFor(start: string): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  const env = { ...process.env, AO_START: start, AO_TITLE: TITLE };
  if (process.platform === "win32") {
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64")],
      env,
    };
  }
  if (process.platform === "darwin") {
    return {
      command: "osascript",
      args: ["-e", `POSIX path of (choose folder with prompt "${TITLE}" default location POSIX file (system attribute "AO_START"))`],
      env,
    };
  }
  return {
    command: "zenity",
    args: ["--file-selection", "--directory", `--title=${TITLE}`, `--filename=${start.replace(/\/?$/, "/")}`],
    env,
  };
}

// เปิดหน้าต่างเลือกโฟลเดอร์ของระบบปฏิบัติการบนเครื่องที่รันเซิร์ฟเวอร์นี้ คืน null ถ้าผู้ใช้ยกเลิก/ปิดหน้าต่าง
// ถ้ามีหน้าต่างเก่าค้างอยู่ (เช่นโผล่หลังหน้าต่างอื่น) จะปิดอันเก่าแล้วเปิดใหม่ให้
export async function pickFolder(
  startPath: string | undefined,
  fallbackDir: string,
): Promise<string | null> {
  cancelPicker();
  const start = await nearestExistingDir(startPath, fallbackDir);
  const { command, args, env } = commandFor(start);

  return new Promise<string | null>((resolve, reject) => {
    const child = spawn(command, args, { env, windowsHide: false, stdio: ["ignore", "pipe", "pipe"] });
    globalForPicker.__agentOfficePicker = child;
    let stdout = "";
    let stderr = "";
    let cancelled = false;

    const timer = setTimeout(() => {
      cancelled = true;
      child.kill();
    }, DIALOG_TIMEOUT_MS);

    const finish = () => {
      clearTimeout(timer);
      if (globalForPicker.__agentOfficePicker === child) globalForPicker.__agentOfficePicker = null;
    };

    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish();
      reject(
        error.code === "ENOENT"
          ? new PickerUnavailableError("no folder dialog is available on this system — type the path instead")
          : error,
      );
    });
    child.on("close", (code) => {
      const wasCurrent = globalForPicker.__agentOfficePicker === child;
      finish();
      const picked = process.platform === "darwin" ? stdout.trim().replace(/\/$/, "") : stdout.trim();
      if (picked) return resolve(picked);
      // ยกเลิก: ผู้ใช้กดปิด / ถูกสั่งปิด / osascript-zenity คืน exit code 1
      const cancelExit = process.platform === "win32" ? code === 0 : code === 0 || code === 1;
      if (cancelled || !wasCurrent || cancelExit || code === null) return resolve(null);
      reject(new Error(stderr.trim().slice(0, 300) || `folder dialog exited with code ${code}`));
    });
  });
}
