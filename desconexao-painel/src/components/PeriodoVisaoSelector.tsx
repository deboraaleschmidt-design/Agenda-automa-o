"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  anosFromMeses,
  buildPeriodo,
  isAnoOnly,
  isMesYm,
  isTotal,
  mesBtnShort,
  mesesNoAno,
  normalizeMesParam,
  parsePeriodo,
} from "../lib/periodo";

type Props = {
  value: string;
  /** YYYY-MM (e opcionalmente anos) disponíveis na fonte (dinâmico via ARQUIVO + base). */
  mesesDisponiveis?: string[];
  onChange: (periodo: string) => void;
  /** Se true, com Ano=TOTAL os meses ficam só TOTAL. Mantido por compat; menu do ano sempre lista TOTAL+meses. */
  disableMesWhenAnoTotal?: boolean;
};

/**
 * Seletor de período: botões de ano; clique no ano abre menu Total + meses.
 * Valor no botão: "2026 · DEZ" quando mês ativo. Lógica/URL: TOTAL | YYYY | YYYY-MM.
 */
export default function PeriodoVisaoSelector({
  value,
  mesesDisponiveis = [],
  onChange,
}: Props) {
  const norm = normalizeMesParam(value || "TOTAL");
  const effectiveValue = norm === "ATUAL" ? "TOTAL" : norm;
  const parsed = parsePeriodo(effectiveValue);

  const fonteSet = new Set(mesesDisponiveis);
  if (parsed.kind === "mes" && parsed.ano && parsed.mesNum) {
    fonteSet.add(buildPeriodo(parsed.ano, parsed.mesNum));
  }
  const fonte = [...fonteSet].sort();

  const anoAtivo =
    parsed.kind === "total" ? "TOTAL" : parsed.ano || "TOTAL";
  const mesAtivo: number | "TOTAL" =
    parsed.kind === "mes" && parsed.mesNum ? parsed.mesNum : "TOTAL";

  const anos = ["TOTAL", ...anosFromMeses(fonte)];
  const [openAno, setOpenAno] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!openAno) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenAno(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenAno(null);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [openAno]);

  const labelAnoBtn = (ano: string): string => {
    if (ano === "TOTAL") return "TOTAL";
    if (anoAtivo === ano && !isTotal(effectiveValue)) {
      if (isMesYm(effectiveValue) && typeof mesAtivo === "number") {
        return `${ano} · ${mesBtnShort(mesAtivo)}`;
      }
      return `${ano} · TOTAL`;
    }
    return ano;
  };

  const pickAnoTotal = () => {
    setOpenAno(null);
    onChange("TOTAL");
  };

  const pickMesDoAno = (ano: string, mesNum: number | "TOTAL") => {
    setOpenAno(null);
    onChange(buildPeriodo(ano, mesNum));
  };

  const toggleAnoMenu = (ano: string) => {
    if (ano === "TOTAL") {
      pickAnoTotal();
      return;
    }
    setOpenAno((cur) => (cur === ano ? null : ano));
  };

  return (
    <div
      className="periodo-visao periodo-visao-anos"
      role="group"
      aria-label="Período"
      ref={rootRef}
    >
      <div className="field-month mes-visao-field">
        <span className="mes-visao-label">Ano / mês</span>
        <div className="mes-visao" role="group" aria-label="Ano">
          {anos.map((a) => {
            const active =
              a === "TOTAL"
                ? isTotal(effectiveValue)
                : anoAtivo === a && !isTotal(effectiveValue);
            const open = openAno === a;
            const meses = a === "TOTAL" ? [] : mesesNoAno(fonte, a);
            return (
              <div key={`ano-${a}`} className="periodo-ano-wrap">
                <button
                  type="button"
                  className={`mes-visao-btn${active ? " is-active" : ""}${open ? " is-open" : ""}`}
                  aria-pressed={active}
                  aria-haspopup={a === "TOTAL" ? undefined : "menu"}
                  aria-expanded={a === "TOTAL" ? undefined : open}
                  aria-controls={a !== "TOTAL" && open ? `${menuId}-${a}` : undefined}
                  onClick={() => toggleAnoMenu(a)}
                >
                  {labelAnoBtn(a)}
                  {a !== "TOTAL" ? (
                    <span className="periodo-ano-caret" aria-hidden>
                      ▾
                    </span>
                  ) : null}
                </button>
                {a !== "TOTAL" && open ? (
                  <div
                    id={`${menuId}-${a}`}
                    className="periodo-ano-menu"
                    role="menu"
                    aria-label={`Mês de ${a}`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className={`periodo-ano-item${isAnoOnly(effectiveValue) && anoAtivo === a ? " is-active" : ""}`}
                      onClick={() => pickMesDoAno(a, "TOTAL")}
                    >
                      TOTAL
                    </button>
                    {meses.map((m) => {
                      const itemActive =
                        isMesYm(effectiveValue) &&
                        anoAtivo === a &&
                        mesAtivo === m;
                      return (
                        <button
                          key={`m-${a}-${m}`}
                          type="button"
                          role="menuitem"
                          className={`periodo-ano-item${itemActive ? " is-active" : ""}`}
                          onClick={() => pickMesDoAno(a, m)}
                        >
                          {mesBtnShort(m)}
                        </button>
                      );
                    })}
                    {meses.length === 0 ? (
                      <p className="periodo-ano-empty">sem dados</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
