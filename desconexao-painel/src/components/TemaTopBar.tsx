"use client";

import Link from "next/link";
import { normalizeMesParam } from "../lib/periodo";

export type TemaId = "desconexao" | "iat" | "neutra" | "financeiro" | "banco";

const TEMAS: Array<{ id: TemaId; label: string; href: string }> = [
  { id: "desconexao", label: "Desconexão", href: "/painel" },
  { id: "iat", label: "IAT", href: "/iat" },
  { id: "neutra", label: "Neutra", href: "/neutra" },
  { id: "financeiro", label: "Financeiro", href: "/financeiro" },
  { id: "banco", label: "Banco", href: "/banco" },
];

type Props = {
  temaAtivo: TemaId;
  mes?: string;
  fechadoLink?: string | null;
  fechadoNome?: string | null;
};

export default function TemaTopBar({
  temaAtivo,
  mes,
  fechadoLink,
  fechadoNome,
}: Props) {
  const norm = mes ? normalizeMesParam(mes) : "";
  const buildHref = (base: string) => {
    if (!norm || norm === "ATUAL") return base;
    if (base === "/banco") return base;
    return `${base}?mes=${encodeURIComponent(norm)}`;
  };

  return (
    <div className="tema-bar" role="navigation" aria-label="Temas">
      <Link className="btn btn-ghost btn-sm" href="/">
        ← Segmentos
      </Link>
      {TEMAS.map((t) => {
        const active = t.id === temaAtivo;
        return (
          <Link
            key={t.id}
            href={buildHref(t.href)}
            className={`mes-visao-btn${active ? " is-active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            {t.label}
          </Link>
        );
      })}
      {fechadoLink ? (
        <a
          className="fechado-link"
          href={fechadoLink}
          target="_blank"
          rel="noopener noreferrer"
        >
          {fechadoNome ? `FECHADO · ${fechadoNome}` : "Abrir FECHADO"} ↗
        </a>
      ) : null}
    </div>
  );
}
