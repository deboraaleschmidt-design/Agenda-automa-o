"use client";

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
  /** Se true, com Ano=TOTAL os meses ficam só TOTAL. */
  disableMesWhenAnoTotal?: boolean;
};

/**
 * Seletor Ano + Mês + TOTAL — 100% dinâmico a partir de mesesDisponiveis.
 * Aceita TOTAL | ATUAL | YYYY | YYYY-MM | YYYYMM.
 */
export default function PeriodoVisaoSelector({
  value,
  mesesDisponiveis = [],
  onChange,
  disableMesWhenAnoTotal = true,
}: Props) {
  const norm = normalizeMesParam(value || "TOTAL");
  const effectiveValue = norm === "ATUAL" ? "TOTAL" : norm;
  const parsed = parsePeriodo(effectiveValue);

  // Garante que o mês atualmente selecionado apareça nas opções mesmo antes do fetch terminar.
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
  const meses =
    anoAtivo === "TOTAL" ? [] : mesesNoAno(fonte, anoAtivo);

  const setAno = (ano: string) => {
    if (ano === "TOTAL") {
      onChange("TOTAL");
      return;
    }
    if (mesAtivo !== "TOTAL" && typeof mesAtivo === "number") {
      const ym = buildPeriodo(ano, mesAtivo);
      const still = fonte.includes(ym);
      onChange(still ? ym : ano);
      return;
    }
    onChange(ano);
  };

  const setMes = (mesNum: number | "TOTAL") => {
    if (anoAtivo === "TOTAL") {
      onChange("TOTAL");
      return;
    }
    onChange(buildPeriodo(anoAtivo, mesNum));
  };

  const mesDisabled = disableMesWhenAnoTotal && anoAtivo === "TOTAL";

  return (
    <div className="periodo-visao" role="group" aria-label="Período">
      <div className="field-month mes-visao-field">
        <span className="mes-visao-label">Ano</span>
        <div className="mes-visao" role="group" aria-label="Ano">
          {anos.map((a) => {
            const active =
              a === "TOTAL"
                ? isTotal(effectiveValue)
                : anoAtivo === a && !isTotal(effectiveValue);
            return (
              <button
                key={`ano-${a}`}
                type="button"
                className={`mes-visao-btn${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => setAno(a)}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field-month mes-visao-field">
        <span className="mes-visao-label">Mês</span>
        <div
          className={`mes-visao${mesDisabled ? " is-disabled" : ""}`}
          role="group"
          aria-label="Mês"
        >
          <button
            type="button"
            className={`mes-visao-btn${mesAtivo === "TOTAL" || isTotal(effectiveValue) || isAnoOnly(effectiveValue) ? " is-active" : ""}`}
            aria-pressed={
              mesAtivo === "TOTAL" ||
              isTotal(effectiveValue) ||
              isAnoOnly(effectiveValue)
            }
            disabled={mesDisabled}
            onClick={() => setMes("TOTAL")}
          >
            TOTAL
          </button>
          {meses.map((m) => {
            const active = isMesYm(effectiveValue) && mesAtivo === m;
            return (
              <button
                key={`m-${m}`}
                type="button"
                className={`mes-visao-btn${active ? " is-active" : ""}`}
                aria-pressed={active}
                disabled={mesDisabled}
                onClick={() => setMes(m)}
              >
                {mesBtnShort(m)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
