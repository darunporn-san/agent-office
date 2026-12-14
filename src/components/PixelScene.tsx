import type { AgentStatus } from "@/data/types";

const HAIR: Record<string, string> = {
  BA: "#3b2a20",
  SA: "#1f1f1f",
  "UX/UI": "#7c3aed",
  Backend: "#5b3a1e",
  Frontend: "#2b1d14",
  DevOps: "#4b5563",
  Reviewer: "#8a3f12",
  Tester: "#161616",
};

const SKIN: Record<string, string> = {
  BA: "#f0b48a",
  SA: "#e3a67c",
  "UX/UI": "#f5c6a0",
  Backend: "#d99a6c",
  Frontend: "#f0b48a",
  DevOps: "#e3a67c",
  Reviewer: "#f5c6a0",
  Tester: "#d99a6c",
};

export function R({ x, y, w, h, f, className }: { x: number; y: number; w: number; h: number; f: string; className?: string }) {
  return <rect x={x} y={y} width={w} height={h} fill={f} className={className} />;
}

function ScreenContent({ role, lit, color }: { role: string; lit: boolean; color: string }) {
  const c = lit ? color : "#27405d";
  if (role === "Frontend") {
    return (
      <text x="40" y="26" textAnchor="middle" fontSize="8" fontWeight="700" fontFamily="Courier New, monospace" fill={lit ? "#7dd3fc" : "#27405d"}>
        {"</>"}
      </text>
    );
  }
  if (role === "Reviewer") {
    return (
      <>
        {[17, 21, 25].map((y) => (
          <g key={y}>
            <R x={33} y={y} w={3} h={3} f={lit ? "#4ade80" : "#27405d"} />
            <R x={38} y={y + 1} w={9} h={1} f={lit ? "#cbd5e1" : "#27405d"} />
          </g>
        ))}
      </>
    );
  }
  if (role === "Tester") {
    return <polygon points="38,16 42,16 42,20 46,27 34,27 38,20" fill={lit ? "#a78bfa" : "#27405d"} />;
  }
  return (
    <>
      <R x={33} y={17} w={10} h={1} f={c} className={lit ? "px-line" : undefined} />
      <R x={33} y={20} w={14} h={1} f={c} className={lit ? "px-line px-line-2" : undefined} />
      <R x={33} y={23} w={8} h={1} f={c} className={lit ? "px-line px-line-3" : undefined} />
      <R x={33} y={26} w={12} h={1} f={c} />
    </>
  );
}

export function PixelDesk({
  role,
  color,
  status,
  skipped,
}: {
  role: string;
  color: string;
  status: AgentStatus;
  skipped: boolean;
}) {
  const hair = HAIR[role] ?? "#333";
  const skin = SKIN[role] ?? "#f0b48a";
  const lit = !skipped && (status === "working" || status === "completed");
  const body = skipped ? "#4b5563" : color;

  return (
    <svg
      className={`pixel-scene${skipped ? " skipped" : ""}`}
      viewBox="0 4 64 40"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <R x={0} y={0} w={64} h={44} f="#1b2b46" />
      <R x={0} y={32} w={64} h={12} f="#243652" />
      <R x={0} y={32} w={64} h={1} f="#142238" />
      <R x={5} y={5} w={11} h={9} f="#2d4a6e" />
      <R x={6} y={6} w={9} h={7} f="#3d6c98" />
      <R x={10} y={6} w={1} h={7} f="#2d4a6e" />
      <R x={50} y={6} w={10} h={1} f="#6b4a37" />
      <R x={51} y={3} w={2} h={3} f="#60a5fa" />
      <R x={54} y={4} w={2} h={2} f="#f472b6" />
      <R x={57} y={2} w={2} h={4} f="#fbbf24" />

      <R x={3} y={34} w={7} h={7} f="#b45f3c" />
      <R x={4} y={26} w={5} h={8} f="#3c9d5d" />
      <R x={2} y={29} w={3} h={5} f="#2f8a4e" />
      <R x={8} y={28} w={3} h={6} f="#2f8a4e" />

      <R x={14} y={33} w={44} h={3} f="#8c624a" />
      <R x={14} y={33} w={44} h={1} f="#b0805f" />
      <R x={17} y={36} w={2} h={7} f="#6b4a37" />
      <R x={53} y={36} w={2} h={7} f="#6b4a37" />

      <R x={30} y={13} w={20} h={16} f="#54728b" />
      <R x={31} y={14} w={18} h={14} f={lit ? "#0a1a2e" : "#0a1220"} />
      <ScreenContent role={role} lit={lit} color={color} />
      <R x={38} y={29} w={4} h={4} f="#54728b" />
      <R x={33} y={32} w={14} h={1} f="#2d3f55" />

      <R x={18} y={22} w={9} h={11} f={body} />
      <R x={19} y={14} w={7} h={7} f={skin} />
      <R x={19} y={13} w={7} h={3} f={hair} />
      <R x={19} y={16} w={1} h={3} f={hair} />
      <R x={21} y={17} w={1} h={1} f="#222" />
      <R x={24} y={17} w={1} h={1} f="#222" />
      <R x={26} y={25} w={7} h={2} f={body} />
      <R x={32} y={25} w={2} h={2} f={skin} />
      {role === "Reviewer" && <R x={20} y={16} w={5} h={1} f="#cbd5e1" />}
    </svg>
  );
}

export function PixelFace({ role, color }: { role: string; color: string }) {
  const hair = HAIR[role] ?? "#333";
  const skin = SKIN[role] ?? "#f0b48a";
  return (
    <svg className="pixel-face" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <R x={0} y={0} w={12} h={12} f="#17304d" />
      <R x={2} y={1} w={8} h={3} f={hair} />
      <R x={2} y={3} w={8} h={6} f={skin} />
      <R x={2} y={3} w={1} h={3} f={hair} />
      <R x={4} y={5} w={1} h={1} f="#222" />
      <R x={7} y={5} w={1} h={1} f="#222" />
      <R x={5} y={7} w={2} h={1} f="#a8553a" />
      <R x={1} y={9} w={10} h={3} f={color} />
    </svg>
  );
}

export function PixelCorner() {
  return (
    <svg className="pixel-corner" viewBox="0 0 70 34" shapeRendering="crispEdges" aria-hidden="true">
      <R x={0} y={30} w={70} h={4} f="#1b2b46" />
      <R x={3} y={22} w={8} h={8} f="#b45f3c" />
      <R x={4} y={10} w={6} h={12} f="#3c9d5d" />
      <R x={1} y={14} w={4} h={8} f="#2f8a4e" />
      <R x={9} y={13} w={4} h={9} f="#2f8a4e" />
      <R x={4} y={6} w={3} h={5} f="#4ade80" />

      <R x={20} y={24} w={20} h={6} f="#e5e7eb" />
      <R x={36} y={20} w={8} h={8} f="#e5e7eb" />
      <R x={36} y={17} w={2} h={4} f="#e5e7eb" />
      <R x={42} y={17} w={2} h={4} f="#e5e7eb" />
      <R x={38} y={23} w={1} h={1} f="#475569" />
      <R x={41} y={23} w={1} h={1} f="#475569" />
      <R x={20} y={22} w={6} h={3} f="#f97316" />
      <text x="46" y="14" fontSize="5" fill="#93c5fd" fontFamily="Courier New, monospace" fontWeight="700">
        z
      </text>
      <text x="51" y="9" fontSize="4" fill="#93c5fd" fontFamily="Courier New, monospace" fontWeight="700">
        z
      </text>

      <R x={54} y={4} w={14} h={26} f="#6b4a37" />
      <R x={55} y={5} w={12} h={24} f="#3a2a20" />
      <R x={56} y={7} w={2} h={6} f="#60a5fa" />
      <R x={59} y={8} w={2} h={5} f="#f472b6" />
      <R x={62} y={7} w={3} h={6} f="#fbbf24" />
      <R x={56} y={16} w={3} h={6} f="#34d399" />
      <R x={60} y={17} w={2} h={5} f="#a78bfa" />
      <R x={63} y={16} w={2} h={6} f="#fb923c" />
    </svg>
  );
}
