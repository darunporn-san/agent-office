"use client";

import { useEffect, useState } from "react";
import { agents, BA_MODELS, isBaModel, type BaModel } from "@/config/agents";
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
  const [baModel, setBaModel] = useState<BaModel>(agents.ba);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${projectId}/team`, { cache: "no-store" });
        if (!response.ok) throw new Error(await apiError(response, "Could not load team"));
        const data = (await response.json()) as { roles: TeamRole[]; baModel: BaModel };
        if (cancelled) return;
        setRoles(data.roles);
        setEnabled(Object.fromEntries(data.roles.map((role) => [role.key, role.enabled])));
        setBaModel(data.baModel);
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

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/team`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, baModel }),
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
        <p className="modal-note">Choose which agents take part in this project&apos;s workflow.</p>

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
                    {role.key === "ba" ? BA_MODELS[baModel] : role.model}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        {roles && (
          <>
            <label className="team-model">
              BA model
              <select
                className="pj-select"
                value={baModel}
                disabled={saving}
                onChange={(event) => {
                  if (isBaModel(event.target.value)) setBaModel(event.target.value);
                }}
              >
                {Object.entries(BA_MODELS).map(([model, label]) => (
                  <option value={model} key={model}>{label}</option>
                ))}
              </select>
            </label>
            <p className="modal-note">
              {enabledKeys.length} / {roles.length} enabled for the next run
              <br />
              Only roles allowed by <code>AGENT_EXECUTABLE_ROLES</code> actually run (default: BA, SA).
            </p>
          </>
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
