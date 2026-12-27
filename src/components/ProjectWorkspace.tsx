"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ProjectInfo } from "@/data/projects";
import { AgentOffice } from "./AgentOffice";
import { TopBar } from "./TopBar";

type Load = { state: "loading" } | { state: "ready"; project: ProjectInfo } | { state: "missing" } | { state: "error"; message: string };

export function ProjectWorkspace({ id }: { id: string }) {
  const [result, setResult] = useState<Load>({ state: "loading" });
  const [setupTeam, setSetupTeam] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("setup") === "team") {
      setSetupTeam(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (cancelled) return;
        if (response.status === 404) return setResult({ state: "missing" });
        if (!response.ok) throw new Error(`Could not load project (HTTP ${response.status})`);
        const data = (await response.json()) as { project: ProjectInfo };
        if (!cancelled) setResult({ state: "ready", project: data.project });
      } catch (err) {
        if (!cancelled) setResult({ state: "error", message: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (result.state === "ready" && result.project.id === id) {
    return <AgentOffice key={id} project={result.project} openTeamConfig={setupTeam}
      onProjectSaved={project => setResult({ state: "ready", project })} />;
  }

  return (
    <div className="desktop">
      <TopBar active="projects" projectView />
      <div className="pj-empty not-found">
        {(result.state === "loading" || result.state === "ready") && <p>Loading...</p>}
        {result.state === "missing" && <p>Project “{id}” was not found.</p>}
        {result.state === "error" && <p>{result.message}</p>}
        {(result.state === "missing" || result.state === "error") && <Link href="/" className="pj-btn">← Back to Projects</Link>}
      </div>
    </div>
  );
}
