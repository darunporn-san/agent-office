"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  DESCRIPTION_MAX,
  NAME_MAX,
  REQUIREMENT_FILE,
  REQUIREMENT_MAX_BYTES,
  slugify,
  type PathInspection,
  type ProjectInfo,
} from "@/data/projects";

type Step = 1 | 2 | 3;

const STEP_LABELS: Record<Step, string> = { 1: "Details", 2: "Location", 3: "Requirement" };

async function apiError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `${fallback} (HTTP ${response.status})`;
}

function joinPath(base: string, leaf: string): string {
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${leaf}`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function NewProjectWizard({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (project: ProjectInfo) => void;
}) {
  const [step, setStep] = useState<Step>(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [baseDir, setBaseDir] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [folderTouched, setFolderTouched] = useState(false);
  const [inspection, setInspection] = useState<PathInspection | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [initGit, setInitGit] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [requirementText, setRequirementText] = useState("");
  const [requirementName, setRequirementName] = useState<string | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inspectSeq = useRef(0);
  const browseSeq = useRef(0);
  const browsingRef = useRef(false);

  useEffect(
    () => () => {
      if (browsingRef.current) void fetch("/api/projects/pick-folder", { method: "DELETE" }).catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    fetch("/api/projects/defaults", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { baseDir?: string } | null) => setBaseDir(data?.baseDir ?? null))
      .catch(() => setBaseDir(null));
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  useEffect(() => {
    if (step === 2 && !folderTouched && baseDir) setFolder(joinPath(baseDir, slugify(name)));
  }, [step, folderTouched, baseDir, name]);

  useEffect(() => {
    if (step < 2) return;
    const value = folder.trim();
    if (!value) {
      setInspection(null);
      setInspectError(null);
      return;
    }
    const seq = ++inspectSeq.current;
    setInspecting(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/projects/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: value }),
        });
        if (seq !== inspectSeq.current) return;
        if (!response.ok) {
          setInspection(null);
          setInspectError(await apiError(response, "Could not check this folder"));
        } else {
          const data = (await response.json()) as { inspection: PathInspection };
          setInspection(data.inspection);
          setInspectError(null);
          setInitGit(false);
        }
      } catch (err) {
        if (seq === inspectSeq.current) {
          setInspection(null);
          setInspectError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (seq === inspectSeq.current) setInspecting(false);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [folder, step]);

  const folderBlocked =
    !folder.trim() ||
    inspecting ||
    !!inspectError ||
    !inspection ||
    !!inspection.error ||
    !!inspection.usedBy ||
    (inspection.exists && !inspection.isDirectory);

  const hasRequirement = requirementText.trim().length > 0;
  const requirementBlocked = hasRequirement && !!inspection?.hasRequirement && !replaceExisting;
  const requirementBytes = new TextEncoder().encode(requirementText).length;
  const requirementTooLarge = requirementBytes > REQUIREMENT_MAX_BYTES;

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > REQUIREMENT_MAX_BYTES) {
      setError(`${file.name} is larger than ${REQUIREMENT_MAX_BYTES / 1000} KB`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      if (text.includes("\0")) {
        setError(`${file.name} does not look like a text file`);
        return;
      }
      setRequirementText(text);
      setRequirementName(file.name);
      setError(null);
    };
    reader.onerror = () => setError(`Could not read ${file.name}`);
    reader.readAsText(file);
  }

  async function browse() {
    const seq = ++browseSeq.current;
    browsingRef.current = true;
    setBrowsing(true);
    setBrowseError(null);
    try {
      const response = await fetch("/api/projects/pick-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startPath: folder.trim() || undefined }),
      });
      if (!response.ok) throw new Error(await apiError(response, "Could not open the folder dialog"));
      const data = (await response.json()) as { path: string | null };
      if (seq === browseSeq.current && data.path) {
        setFolder(data.path);
        setFolderTouched(true);
      }
    } catch (err) {
      if (seq === browseSeq.current) setBrowseError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === browseSeq.current) {
        browsingRef.current = false;
        setBrowsing(false);
      }
    }
  }

  async function cancelBrowse() {
    await fetch("/api/projects/pick-folder", { method: "DELETE" }).catch(() => undefined);
  }

  async function create() {
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          path: folder.trim(),
          initGit: initGit && inspection?.gitAvailable === true && !inspection.isGit,
          requirement: hasRequirement ? { content: requirementText, replace: replaceExisting } : null,
        }),
      });
      if (!response.ok) throw new Error(await apiError(response, "Could not create project"));
      const data = (await response.json()) as { project: ProjectInfo };
      onCreated(data.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  function next() {
    setError(null);
    if (step === 1 && name.trim()) setStep(2);
    else if (step === 2 && !folderBlocked) setStep(3);
  }

  function locationStatus() {
    if (inspecting) return <div className="wiz-status info">Checking folder...</div>;
    if (inspectError) return <div className="wiz-status bad">{inspectError}</div>;
    if (!inspection) return null;
    if (inspection.error) return <div className="wiz-status bad">{inspection.error}</div>;
    if (inspection.usedBy) {
      return <div className="wiz-status bad">This folder is already used by project “{inspection.usedBy}”.</div>;
    }
    if (!inspection.exists) {
      return <div className="wiz-status new">Folder not found — it will be created{initGit ? " and set up as a git repository" : ""}.</div>;
    }
    if (inspection.isGit) {
      const nested = inspection.gitRoot && inspection.gitRoot !== inspection.resolved;
      return (
        <div className="wiz-status ok">
          Git repository found{inspection.branch ? ` on branch “${inspection.branch}”` : ""}
          {nested ? ` (repository root: ${inspection.gitRoot})` : ""}. {inspection.entryCount} item(s) in the folder, all kept as they are.
        </div>
      );
    }
    return (
      <div className="wiz-status ok">
        Folder found, but it is not a git repository ({inspection.entryCount} item(s), all kept as they are).
      </div>
    );
  }

  const showGitOption = !!inspection && !inspection.isGit && !inspection.error && !inspection.usedBy;

  return (
    <div className="modal-backdrop">
      <div
        className="modal wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wizard-title"
      >
        <h3 id="wizard-title" className="wizard-title">+ New project</h3>
        <ol className="wizard-steps">
          {([1, 2, 3] as Step[]).map((item) => (
            <li key={item} className={item === step ? "active" : item < step ? "done" : undefined}>
              <b>{item < step ? "✓" : item}</b> {STEP_LABELS[item]}
            </li>
          ))}
        </ol>

        {step === 1 && (
          <div className="wizard-body">
            <label>
              <span>Project name</span>
              <input
                autoFocus
                value={name}
                maxLength={NAME_MAX}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && next()}
                placeholder="e.g. Shopping Cart"
              />
            </label>
            <label>
              <span>Description (optional)</span>
              <input
                value={description}
                maxLength={DESCRIPTION_MAX}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What are you building?"
              />
            </label>
          </div>
        )}

        {step === 2 && (
          <div className="wizard-body">
            <label>
              <span>Project folder on this machine</span>
              <div className="folder-row">
                <input
                  autoFocus
                  value={folder}
                  onChange={(event) => {
                    setFolder(event.target.value);
                    setFolderTouched(true);
                  }}
                  placeholder="C:\Projects\my-app"
                  spellCheck={false}
                />
                <button type="button" className="pj-btn browse-btn" onClick={() => void browse()}>
                  {browsing ? "Browse again" : "▢ Browse..."}
                </button>
              </div>
            </label>
            {browsing && (
              <div className="wiz-status info browse-wait">
                <span>
                  A folder dialog opened on your computer. Pick a folder, or use “Make New Folder” in the dialog to
                  create one. Can&apos;t see it? Press Browse again to bring up a fresh one.
                </span>
                <button type="button" className="pj-btn" onClick={() => void cancelBrowse()}>Close dialog</button>
              </div>
            )}
            {browseError && <div className="wiz-status bad">{browseError}</div>}
            <p className="wizard-hint">
              Browse to an existing folder or git repository (you can make a new folder in the dialog), or type a path.
              A path that does not exist yet will be created.
            </p>
            {locationStatus()}
            {showGitOption && inspection && (
              <label className="wizard-check">
                <input
                  type="checkbox"
                  checked={initGit}
                  disabled={!inspection.gitAvailable}
                  onChange={(event) => setInitGit(event.target.checked)}
                />
                <span>
                  Initialize a git repository
                  {!inspection.gitAvailable && " (git was not found on this machine)"}
                </span>
              </label>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="wizard-body">
            <div className="wizard-actions-row">
              <label className="pj-btn file-btn">
                ⤒ Choose file (.md, .txt)
                <input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={onFile} hidden />
              </label>
              {requirementName && <span className="muted">{requirementName} · {formatBytes(requirementBytes)}</span>}
            </div>
            <label>
              <span>…or paste the requirement</span>
              <textarea
                rows={8}
                value={requirementText}
                onChange={(event) => {
                  setRequirementText(event.target.value);
                  setRequirementName(null);
                }}
                placeholder="# Requirement&#10;- ..."
              />
            </label>
            <p className="wizard-hint">
              Saved as <code>{REQUIREMENT_FILE}</code> inside the project folder. You can skip this and add it later from the
              dashboard.
            </p>
            {requirementTooLarge && <div className="wiz-status bad">Too large (max {REQUIREMENT_MAX_BYTES / 1000} KB).</div>}
            {hasRequirement && inspection?.hasRequirement && (
              <label className="wizard-check warn">
                <input type="checkbox" checked={replaceExisting} onChange={(event) => setReplaceExisting(event.target.checked)} />
                <span>{REQUIREMENT_FILE} already exists in this folder — replace it</span>
              </label>
            )}
          </div>
        )}

        {error && <div className="pj-error" role="alert">{error}</div>}

        <div className="modal-actions wizard-footer">
          <button type="button" className="pj-btn" onClick={onClose} disabled={submitting}>Cancel</button>
          <span className="spacer" />
          {step > 1 && (
            <button type="button" className="pj-btn" onClick={() => setStep((step - 1) as Step)} disabled={submitting}>← Back</button>
          )}
          {step < 3 ? (
            <button
              type="button"
              className="pj-btn primary"
              onClick={next}
              disabled={step === 1 ? !name.trim() : folderBlocked}
            >
              Next →
            </button>
          ) : (
            <>
              {!hasRequirement && (
                <span className="muted skip-note">No requirement — you can add it later</span>
              )}
              <button
                type="button"
                className="pj-btn primary"
                onClick={() => void create()}
                disabled={submitting || requirementBlocked || requirementTooLarge}
              >
                {submitting ? "Creating..." : "Create project"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
