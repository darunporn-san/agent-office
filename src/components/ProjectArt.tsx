import type { ProjectArtKind } from "@/data/projects";
import { R } from "./PixelScene";

function Screen({ kind }: { kind: ProjectArtKind }) {
  if (kind === "cart") {
    return (
      <>
        <R x={17} y={19} w={7} h={1} f="#22d3ee" />
        <R x={18} y={20} w={1} h={3} f="#22d3ee" />
        <R x={19} y={23} w={6} h={1} f="#22d3ee" />
        <R x={24} y={20} w={1} h={3} f="#22d3ee" />
        <R x={19} y={21} w={4} h={1} f="#22d3ee" />
        <R x={20} y={25} w={1} h={1} f="#22d3ee" />
        <R x={23} y={25} w={1} h={1} f="#22d3ee" />
      </>
    );
  }
  if (kind === "chart") {
    return (
      <>
        <R x={18} y={23} w={2} h={3} f="#34d399" />
        <R x={21} y={21} w={2} h={5} f="#22d3ee" />
        <R x={24} y={19} w={2} h={7} f="#a78bfa" />
        <R x={27} y={22} w={2} h={4} f="#34d399" />
      </>
    );
  }
  if (kind === "coins") {
    return (
      <>
        <R x={19} y={21} w={6} h={4} f="#fbbf24" />
        <R x={20} y={20} w={4} h={1} f="#fcd34d" />
        <R x={26} y={23} w={4} h={3} f="#f59e0b" />
      </>
    );
  }
  if (kind === "calendar") {
    return (
      <>
        <R x={18} y={19} w={10} h={7} f="#93c5fd" />
        <R x={18} y={19} w={10} h={2} f="#2563eb" />
        <R x={19} y={22} w={2} h={1} f="#2d4a6e" />
        <R x={22} y={22} w={2} h={1} f="#2d4a6e" />
        <R x={25} y={22} w={2} h={1} f="#2d4a6e" />
        <R x={19} y={24} w={2} h={1} f="#2d4a6e" />
      </>
    );
  }
  return (
    <>
      <R x={18} y={20} w={8} h={1} f="#22d3ee" />
      <R x={18} y={22} w={11} h={1} f="#a78bfa" />
      <R x={18} y={24} w={6} h={1} f="#22d3ee" />
    </>
  );
}

function Prop({ kind }: { kind: ProjectArtKind }) {
  if (kind === "cart") {
    return (
      <>
        <R x={31} y={30} w={6} h={5} f="#d97706" />
        <R x={31} y={30} w={6} h={1} f="#fbbf24" />
        <R x={3} y={9} w={8} h={7} f="#2d4a6e" />
        <R x={4} y={10} w={6} h={5} f="#22d3ee" />
      </>
    );
  }
  if (kind === "calendar") {
    return (
      <>
        <R x={4} y={6} w={9} h={11} f="#e0f2fe" />
        <R x={4} y={6} w={9} h={3} f="#2563eb" />
        <R x={5} y={11} w={2} h={2} f="#2563eb" />
        <R x={8} y={11} w={2} h={2} f="#fb7185" />
        <R x={5} y={14} w={2} h={2} f="#2563eb" />
      </>
    );
  }
  if (kind === "coins") {
    return (
      <>
        <R x={30} y={32} w={5} h={3} f="#fbbf24" />
        <R x={30} y={30} w={5} h={2} f="#f59e0b" />
        <R x={4} y={8} w={9} h={10} f="#2d4a6e" />
        <R x={5} y={9} w={2} h={8} f="#f472b6" />
        <R x={8} y={9} w={2} h={8} f="#38bdf8" />
      </>
    );
  }
  if (kind === "chart") {
    return (
      <>
        <R x={4} y={7} w={10} h={10} f="#10243b" />
        <R x={5} y={13} w={2} h={3} f="#34d399" />
        <R x={8} y={10} w={2} h={6} f="#22d3ee" />
        <R x={11} y={8} w={2} h={8} f="#a78bfa" />
      </>
    );
  }
  return <R x={4} y={8} w={9} h={9} f="#2d4a6e" />;
}

export function ProjectArt({ kind }: { kind: ProjectArtKind }) {
  return (
    <svg className="project-art" viewBox="0 0 40 40" shapeRendering="crispEdges" aria-hidden="true">
      <R x={0} y={0} w={40} h={40} f="#1b2b46" />
      <R x={0} y={28} w={40} h={12} f="#243652" />
      <R x={0} y={28} w={40} h={1} f="#142238" />
      <Prop kind={kind} />
      <R x={14} y={16} w={18} h={13} f="#6b7280" />
      <R x={15} y={17} w={16} h={11} f="#0b1020" />
      <Screen kind={kind} />
      <R x={21} y={29} w={4} h={2} f="#6b7280" />
      <R x={12} y={31} w={26} h={3} f="#8b5a3c" />
      <R x={12} y={31} w={26} h={1} f="#b07a52" />
      <R x={14} y={34} w={2} h={6} f="#5a3b27" />
      <R x={34} y={34} w={2} h={6} f="#5a3b27" />
      <R x={2} y={30} w={6} h={7} f="#b45f3c" />
      <R x={3} y={24} w={4} h={6} f="#3c9d5d" />
      <R x={1} y={26} w={3} h={4} f="#2f8a4e" />
      <R x={6} y={26} w={3} h={4} f="#2f8a4e" />
    </svg>
  );
}

export function ProjectHero() {
  return (
    <svg className="project-hero" viewBox="0 0 60 40" shapeRendering="crispEdges" aria-hidden="true">
      <R x={0} y={0} w={60} h={40} f="#1b2b46" />
      <R x={0} y={31} w={60} h={9} f="#243652" />
      <R x={3} y={3} w={24} h={20} f="#091322" />
      <R x={4} y={4} w={22} h={18} f="#2d4a6e" />
      <R x={4} y={4} w={22} h={6} f="#3d6c98" />
      <R x={5} y={12} w={4} h={10} f="#10243b" />
      <R x={10} y={9} w={5} h={13} f="#10243b" />
      <R x={16} y={13} w={4} h={9} f="#10243b" />
      <R x={21} y={8} w={4} h={14} f="#10243b" />
      <R x={11} y={11} w={1} h={1} f="#fde68a" />
      <R x={13} y={14} w={1} h={1} f="#fde68a" />
      <R x={22} y={11} w={1} h={1} f="#fde68a" />
      <R x={6} y={15} w={1} h={1} f="#fde68a" />
      <R x={17} y={16} w={1} h={1} f="#fde68a" />
      <R x={14} y={3} w={1} h={19} f="#091322" />
      <R x={44} y={4} w={13} h={14} f="#2d4a6e" />
      <R x={45} y={5} w={2} h={6} f="#f472b6" />
      <R x={48} y={6} w={2} h={5} f="#38bdf8" />
      <R x={51} y={5} w={3} h={6} f="#fbbf24" />
      <R x={45} y={13} w={3} h={4} f="#34d399" />
      <R x={49} y={13} w={2} h={4} f="#a78bfa" />
      <R x={30} y={14} w={14} h={12} f="#6b7280" />
      <R x={31} y={15} w={12} h={10} f="#0b1020" />
      <R x={34} y={17} w={6} h={5} f="#22d3ee" />
      <R x={35} y={18} w={1} h={1} f="#0b1020" />
      <R x={38} y={18} w={1} h={1} f="#0b1020" />
      <R x={36} y={20} w={2} h={1} f="#0b1020" />
      <R x={35} y={26} w={4} h={2} f="#6b7280" />
      <R x={20} y={28} w={32} h={3} f="#8b5a3c" />
      <R x={20} y={28} w={32} h={1} f="#b07a52" />
      <R x={22} y={31} w={2} h={9} f="#5a3b27" />
      <R x={48} y={31} w={2} h={9} f="#5a3b27" />
      <R x={45} y={18} w={2} h={10} f="#fbbf24" />
      <R x={43} y={16} w={6} h={3} f="#f59e0b" />
      <R x={4} y={32} w={7} h={7} f="#b45f3c" />
      <R x={5} y={24} w={5} h={8} f="#3c9d5d" />
      <R x={2} y={27} w={3} h={5} f="#2f8a4e" />
      <R x={9} y={26} w={3} h={6} f="#2f8a4e" />
    </svg>
  );
}
