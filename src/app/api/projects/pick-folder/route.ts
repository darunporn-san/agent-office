import { NextResponse } from "next/server";
import { PickerUnavailableError, cancelPicker, pickFolder } from "@/lib/folder-picker";
import { rejectNonLocal } from "@/lib/local-request";
import { isJsonRequest } from "@/lib/runner";
import { projectsBaseDir } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "content-type must be application/json" }, { status: 415 });
  }
  const body = (await request.json().catch(() => null)) as { startPath?: unknown } | null;
  const startPath = typeof body?.startPath === "string" ? body.startPath : undefined;

  try {
    return NextResponse.json({ path: await pickFolder(startPath, projectsBaseDir()) });
  } catch (error) {
    if (error instanceof PickerUnavailableError) return NextResponse.json({ error: error.message }, { status: 501 });
    return NextResponse.json(
      { error: `could not open the folder dialog: ${error instanceof Error ? error.message : String(error)}` },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  return NextResponse.json({ closed: cancelPicker() });
}
