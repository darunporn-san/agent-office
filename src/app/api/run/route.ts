import { readdir, stat } from "node:fs/promises";
import { NextResponse } from "next/server";
import { RUN_ID_PATTERN, runsRoot, stateFile } from "@/lib/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let names: string[];
  try {
    names = await readdir(runsRoot());
  } catch {
    return NextResponse.json({ runs: [] });
  }

  const runs: Array<{ runId: string; updatedAt: number }> = [];
  for (const name of names) {
    if (!RUN_ID_PATTERN.test(name)) continue;
    try {
      const info = await stat(stateFile(name));
      runs.push({ runId: name, updatedAt: info.mtimeMs });
    } catch {
      // โฟลเดอร์ที่ไม่มี state.json ไม่ใช่รอบของ agent office
    }
  }
  runs.sort((a, b) => b.updatedAt - a.updatedAt);
  return NextResponse.json({ runs });
}