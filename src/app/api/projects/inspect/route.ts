import { NextResponse } from "next/server";
import { rejectNonLocal } from "@/lib/local-request";
import { isJsonRequest } from "@/lib/runner";
import { WorkspaceError, inspectPath } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }
  const body = (await request.json().catch(() => null)) as { path?: unknown } | null;
  try {
    return NextResponse.json({ inspection: await inspectPath(typeof body?.path === "string" ? body.path : "") });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
