"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

const NAV = [
  { id: "dashboard", icon: "⌂", label: "Dashboard" },
  { id: "projects", icon: "▢", label: "Projects", href: "/" },
  { id: "agents", icon: "♙", label: "Agents" },
  { id: "artifacts", icon: "❖", label: "Artifacts" },
  { id: "reports", icon: "▥", label: "Reports" },
  { id: "settings", icon: "⚙", label: "Settings" },
];

const nowClock = () => new Date().toLocaleTimeString("th-TH", { hour12: false });

export function TopBar({
  active,
  projectView = false,
  children,
}: {
  active: "dashboard" | "projects";
  projectView?: boolean;
  children?: ReactNode;
}) {
  const [clock, setClock] = useState("--:--:--");

  useEffect(() => {
    setClock(nowClock());
    const timer = window.setInterval(() => setClock(nowClock()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="topbar">
      <span className="logo" aria-hidden="true">▦</span>
      <strong className="brand">MY AGENT OFFICE</strong>
      <span className="version">v0.2.0</span>
      <nav className="nav">
        {NAV.filter((item) => projectView ? item.id === "dashboard" || item.id === "projects" : item.id !== "dashboard").map((item) => {
          const content = (
            <>
              <i>{item.icon}</i> {item.label}
            </>
          );
          const className = item.id === active ? "active" : undefined;
          return item.href ? (
            <Link key={item.id} href={item.href} className={className}>
              {content}
            </Link>
          ) : (
            <span key={item.id} className={className}>
              {content}
            </span>
          );
        })}
      </nav>
      <div className="topbar-actions">{children}</div>
      <span className="clock">{clock}</span>
      {!projectView && <span className="menu-status">● System Ready</span>}
    </header>
  );
}
