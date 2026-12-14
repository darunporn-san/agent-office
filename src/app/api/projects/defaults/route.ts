import { NextResponse } from "next/server";
import { rejectNonLocal } from "@/lib/local-request";
import { isGitAvailable, projectsBaseDir } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  return NextResponse.json({ baseDir: projectsBaseDir(), gitAvailable: await isGitAvailable() });
}
