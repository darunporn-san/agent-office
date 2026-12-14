import { NextResponse } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function hostname(value: string): string {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

// ตัวนี้แตะไฟล์ในเครื่อง จึงรับเฉพาะคำขอที่มาจาก localhost เท่านั้น (ไม่ให้เครื่องอื่นใน LAN สั่งสร้างโฟลเดอร์ได้)
export function rejectNonLocal(request: Request): NextResponse | null {
  const host = hostname(request.headers.get("host") ?? "");
  const origin = request.headers.get("origin");
  const originHost = origin ? hostname(origin) : host;
  if (!LOCAL_HOSTS.has(host) || !LOCAL_HOSTS.has(originHost)) {
    return NextResponse.json(
      { error: "this endpoint only accepts requests from localhost" },
      { status: 403 },
    );
  }
  return null;
}
