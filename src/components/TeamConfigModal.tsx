"use client";

import { useEffect, useState } from "react";
import type { TeamRole } from "@/data/projects";

async function apiError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `${fallback} (HTTP ${response.status})`;
}

export function TeamConfigModal({
  projectId,
  onClose,
  onSaved,
}: {
  projectId: string;
  onClose: () => void;
  onSaved: (roles: TeamRole[]) => void;
}) {
  const [roles, setRoles] = useState<TeamRole[] | null>(null);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${projectId}/team`, { cache: "no-store" });
        if (!response.ok) throw new Error(await apiError(response, "Could not load team"));
        const data = (await response.json()) as { roles: TeamRole[] };
        if (cancelled) return;
        setRoles(data.roles);
        setEnabled(Object.fromEntries(data.roles.map((role) => [role.key, role.enabled])));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const enabledKeys = roles?.filter((role) => enabled[role.key]).map((role) => role.key) ?? [];
  const runnable = roles?.filter((role) => enabled[role.key] && role.available) ?? [];
  const tester = runnable.find((role) => role.key === "tester");
  const hasDeveloper = runnable.some((role) => role.key === "frontend" || role.key === "backend");
  const hasReviewer = runnable.some((role) => role.key === "reviewer");

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/team`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error(await apiError(response, "Could not save team"));
      const data = (await response.json()) as { roles: TeamRole[] };
      onSaved(data.roles);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div
        className="modal team-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-title"
      >
        <h3 id="team-title">♙ Configure team</h3>
        <p className="modal-note">
          หลังอนุมัติ Requirement ระบบจะเริ่มงานตามบทบาทที่เลือก
        </p>

        {!roles && !error && <p className="muted">Loading...</p>}
        {roles && (
          <ul className="team-config">
            {roles.map((role) => (
              <li key={role.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={!!enabled[role.key]}
                    onChange={(event) => setEnabled((current) => ({ ...current, [role.key]: event.target.checked }))}
                  />
                  <span className="dot" style={{ background: role.color }} />
                  <strong>{role.role}</strong>
                  <span className="muted">{role.name}</span>
                  <span className="agent-model">
                    {role.available ? role.model : "ยังไม่เปิดให้รัน"}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        {roles && (
          <div className="team-scope" aria-live="polite">
            <strong>รอบถัดไป · {runnable.map((role) => role.role).join(" + ") || "ยังไม่มี Agent ที่รันได้"}</strong>
            {tester && (
              <p>
                {!enabled.ba || !runnable.some((role) => role.key === "ba")
                  ? "Tester ต้องใช้ Acceptance Criteria จาก BA กรุณาเปิด BA"
                  : !hasDeveloper || !tester.canExecuteTests
                    ? "Tester · ตรวจ Requirement วางแผน และเขียน Functional Test Cases แยกไฟล์ตามงานที่เปิดไว้"
                    : hasReviewer
                      ? "Tester · เตรียม Test Case แล้วรันเมื่อ Review ยืนยันว่า Build พร้อม"
                      : "Tester · เปิด Reviewer เพื่อยืนยันว่า Build พร้อมก่อนรันทดสอบ"}
              </p>
            )}
            {enabledKeys.length > runnable.length && <p>บทบาทที่เซิร์ฟเวอร์ยังไม่เปิดให้รันจะถูกข้าม</p>}
          </div>
        )}

        {error && <div className="pj-error" role="alert">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="pj-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="pj-btn primary" onClick={() => void save()} disabled={saving || !roles || enabledKeys.length === 0}>
            {saving ? "Saving..." : "Save team"}
          </button>
        </div>
      </div>
    </div>
  );
}
