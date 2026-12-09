"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IatBase, IatPayload } from "../lib/iat-parse";
import {
  anoDaSerie,
  farolImprodutivas,
  farolProducao,
  farolRetornos,
  fmtNum,
  fmtPct,
  labelYmCurto,
  mesesComparacao,
  mesesDoAno,
  tendenciaProd,
  type FarolNivel,
  type TechProducao,
} from "../lib/iat-resumo";
import { labelPeriodo } from "../lib/periodo";
import {
  buildOfensorResumo,
  mesOfRetorno,
  type RetornoLinha,
  type RetornosPayload,
} from "../lib/retornos-parse";
import { ymMatchesPeriodo } from "../lib/periodo";

type Props = {
  mes: string;
  base: IatBase;
  onMesesDisponiveis?: (meses: string[]) => void;
  refreshSignal?: number;
};

function filterRanking(
  ranking: IatPayload["ranking"] | undefined,
  base: IatBase,
): TechProducao[] {
  const list = ranking || [];
  if (base === "TOTAL") return list;
  return list.filter(
    (r) =>
      r.base === base ||
      (base === "PORTO ALEGRE" && r.base.toUpperCase().includes("PORTO")),
  );
}

function filterRetornosMes(lines: RetornoLinha[], mes: string): RetornoLinha[] {
  return lines.filter((l) => {
    const ym = mesOfRetorno(l);
    if (!ym) return mes.trim().toUpperCase() === "TOTAL";
    return ymMatchesPeriodo(ym, mes);
  });
}

function FarolDot({ nivel }: { nivel: FarolNivel }) {
  return (
    <span
      className={`iat-farol-dot iat-farol-${nivel}`}
      title={nivel === "sem_dados" ? "sem dados" : nivel}
      aria-label={nivel === "sem_dados" ? "sem dados" : nivel}
    />
  );
}

function SparkLine({
  points,
}: {
  points: Array<{ ym: string; label: string; value: number | null }>;
}) {
  const vals = points
    .map((p) => p.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length === 0) {
    return <p className="painel-foot">sem dados</p>;
  }
  const max = Math.max(...vals, 1);
  const w = Math.max(280, points.length * 48);
  const h = 120;
  const pad = 16;
  const coords = points.map((p, i) => {
    const x = pad + (i * (w - pad * 2)) / Math.max(points.length - 1, 1);
    const y =
      p.value === null
        ? null
        : h - pad - ((p.value / max) * (h - pad * 2));
    return { ...p, x, y };
  });
  const path = coords
    .filter((c) => c.y !== null)
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${(c.y as number).toFixed(1)}`)
    .join(" ");

  return (
    <div className="iat-resumo-chart" role="img" aria-label="Produtividade mensal TCI">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h}>
        <path d={path} className="iat-resumo-line" fill="none" />
        {coords.map((c) =>
          c.y === null ? null : (
            <circle
              key={c.ym}
              cx={c.x}
              cy={c.y}
              r={4}
              className="iat-resumo-dot"
            />
          ),
        )}
      </svg>
      <div className="iat-resumo-chart-labels">
        {points.map((p) => (
          <span key={p.ym}>
            {p.label}
            <em>{p.value === null ? "sem dados" : fmtNum(p.value)}</em>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function IatResumoView({
  mes,
  base,
  onMesesDisponiveis,
  refreshSignal = 0,
}: Props) {
  const [data, setData] = useState<IatPayload | null>(null);
  const [prevData, setPrevData] = useState<IatPayload | null>(null);
  const [series, setSeries] = useState<
    Array<{ ym: string; produtivas: number | null }>
  >([]);
  const [retornos, setRetornos] = useState<RetornosPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeq = useRef(0);

  const loadIat = useCallback(async (m: string, refresh = false) => {
    const q = new URLSearchParams({ mes: m });
    if (refresh) q.set("refresh", "1");
    const res = await fetch(`/api/iat?${q}`, {
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        message?: string;
      } | null;
      throw new Error(body?.message || `HTTP ${res.status}`);
    }
    return (await res.json()) as IatPayload;
  }, []);

  const loadRetornos = useCallback(async (refresh = false) => {
    const q = new URLSearchParams();
    if (refresh) q.set("refresh", "1");
    const res = await fetch(`/api/retornos?${q}`, {
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        message?: string;
      } | null;
      throw new Error(body?.message || `HTTP ${res.status}`);
    }
    return (await res.json()) as RetornosPayload;
  }, []);

  useEffect(() => {
    const seq = ++reqSeq.current;
    const refresh = refreshSignal > 0;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const [iat, ret] = await Promise.all([
          loadIat(mes, refresh),
          loadRetornos(refresh),
        ]);
        if (seq !== reqSeq.current) return;

        setData(iat);
        setRetornos(ret);

        const mesesUnion = [
          ...(iat.meses_disponiveis || []),
          ...(ret.meses_disponiveis || []),
        ];
        if (onMesesDisponiveis && mesesUnion.length) {
          onMesesDisponiveis(mesesUnion);
        }

        const cmp = mesesComparacao(mes, mesesUnion);
        if (cmp.anterior && cmp.anterior !== mes) {
          try {
            const prev = await loadIat(cmp.anterior, false);
            if (seq !== reqSeq.current) return;
            setPrevData(prev);
          } catch {
            if (seq !== reqSeq.current) return;
            setPrevData(null);
          }
        } else {
          setPrevData(null);
        }

        const ano = anoDaSerie(mes, mesesUnion);
        if (ano) {
          const yms = mesesDoAno(ano, mesesUnion);
          const mensais = await Promise.all(
            yms.map(async (ym) => {
              try {
                const payload = await loadIat(ym, false);
                const rank = filterRanking(payload.ranking, base);
                if (rank.length === 0) return { ym, produtivas: null as number | null };
                const sum = rank.reduce((s, r) => s + r.produtivas, 0);
                return { ym, produtivas: sum };
              } catch {
                return { ym, produtivas: null as number | null };
              }
            }),
          );
          if (seq !== reqSeq.current) return;
          setSeries(mensais);
        } else {
          setSeries([]);
        }
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setData(null);
        setRetornos(null);
        setPrevData(null);
        setSeries([]);
        setError(e instanceof Error ? e.message : "Falha");
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    })();
  }, [base, loadIat, loadRetornos, mes, onMesesDisponiveis, refreshSignal]);

  const ranking = useMemo(
    () => filterRanking(data?.ranking, base),
    [data, base],
  );
  const rankingPrev = useMemo(
    () => filterRanking(prevData?.ranking, base),
    [prevData, base],
  );

  const prodFarol = useMemo(() => farolProducao(ranking), [ranking]);
  const improdFarol = useMemo(() => farolImprodutivas(ranking), [ranking]);

  const retFiltered = useMemo(() => {
    const all = [
      ...(retornos?.com_historico || []),
      ...(retornos?.sem_historico || []),
    ];
    return filterRetornosMes(all, mes);
  }, [retornos, mes]);

  const ofensorPai = useMemo(() => {
    const built = buildOfensorResumo(retFiltered);
    return built.ofensor_pai
      .filter((o) => {
        const u = String(o.label || "").toUpperCase();
        return o.label && !u.includes("SEM HIST");
      })
      .map((o) => ({ tecnico: o.label, retornos: o.retornos }));
  }, [retFiltered]);

  const retFarol = useMemo(
    () => farolRetornos(ranking, ofensorPai),
    [ranking, ofensorPai],
  );

  const tendencias = useMemo(
    () => tendenciaProd(ranking, prevData ? rankingPrev : null),
    [ranking, rankingPrev, prevData],
  );

  const mediaProd =
    prodFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe ?? null;
  const cmp = useMemo(
    () =>
      mesesComparacao(mes, [
        ...(data?.meses_disponiveis || []),
        ...(retornos?.meses_disponiveis || []),
      ]),
    [mes, data, retornos],
  );

  const chartPoints = series.map((s) => ({
    ym: s.ym,
    label: labelYmCurto(s.ym),
    value: s.produtivas,
  }));

  return (
    <div className="iat-resumo">
      <div className="ops-lead reveal iat-resumo-lead">
        <div>
          <p className="ops-kicker">Resumo IAT · faróis da equipe</p>
          <h1 className="ops-title">{labelPeriodo(mes)}</h1>
          <p className="ops-sub">
            Base {base}
            {cmp.atual
              ? ` · tendência ${labelYmCurto(cmp.atual)}${
                  cmp.anterior ? ` vs ${labelYmCurto(cmp.anterior)}` : ""
                }`
              : ""}
          </p>
        </div>
        {loading ? <p className="ops-note">Carregando…</p> : null}
      </div>

      {error ? <p className="banner-error">{error}</p> : null}
      {data && data.status !== "ok" && data.mensagem ? (
        <div className="conferir-banner" role="alert">
          <strong>Sem dados:</strong> {data.mensagem}
        </div>
      ) : null}

      <section className="painel-block iat-resumo-block" aria-labelledby="farol-prod">
        <div className="painel-block-head">
          <h2 id="farol-prod">Produção com farol</h2>
          <span>
            média equipe:{" "}
            {mediaProd === null
              ? "sem dados"
              : fmtNum(Math.round(mediaProd * 10) / 10)}
          </span>
        </div>
        {prodFarol.length === 0 ? (
          <p className="painel-foot" style={{ padding: "1rem" }}>
            sem dados
          </p>
        ) : (
          <ul className="iat-farol-list">
            {prodFarol.map((r) => (
              <li
                key={`p-${r.tecnico}-${r.base}`}
                className={`iat-farol-row${r.destaqueMax ? " is-destaque" : ""}`}
              >
                <FarolDot nivel={r.nivel} />
                <div className="iat-farol-meta">
                  <strong>{r.tecnico}</strong>
                  {r.destaqueMax ? (
                    <span className="iat-farol-tag">maior produção</span>
                  ) : null}
                  {r.rotulo ? (
                    <span className="iat-farol-tag is-alerta">{r.rotulo}</span>
                  ) : null}
                </div>
                <span className="iat-farol-val">{fmtNum(r.produtivas)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="painel-block iat-resumo-block" aria-labelledby="farol-imp">
        <div className="painel-block-head">
          <h2 id="farol-imp">Improdutivas com farol</h2>
          <span>
            média %:{" "}
            {improdFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe != null
              ? fmtPct(
                  improdFarol.find((r) => r.mediaEquipe !== null)!.mediaEquipe,
                )
              : "sem dados"}
          </span>
        </div>
        {improdFarol.length === 0 ? (
          <p className="painel-foot" style={{ padding: "1rem" }}>
            sem dados
          </p>
        ) : (
          <ul className="iat-farol-list">
            {improdFarol.map((r) => (
              <li
                key={`i-${r.tecnico}-${r.base}`}
                className={`iat-farol-row${r.destaqueMax ? " is-destaque" : ""}`}
              >
                <FarolDot nivel={r.nivel} />
                <div className="iat-farol-meta">
                  <strong>{r.tecnico}</strong>
                  {r.destaqueMax ? (
                    <span className="iat-farol-tag">mais improdutivas</span>
                  ) : null}
                </div>
                <span className="iat-farol-val">
                  {r.taxa === null
                    ? "sem dados"
                    : `${fmtPct(r.taxa)} · ${fmtNum(r.numerador)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="painel-block iat-resumo-block" aria-labelledby="farol-ret">
        <div className="painel-block-head">
          <h2 id="farol-ret">Retornos com farol</h2>
          <span>
            média taxa:{" "}
            {retFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe != null
              ? fmtPct(retFarol.find((r) => r.mediaEquipe !== null)!.mediaEquipe)
              : "sem dados"}
          </span>
        </div>
        {retFarol.length === 0 ? (
          <p className="painel-foot" style={{ padding: "1rem" }}>
            sem dados
          </p>
        ) : (
          <ul className="iat-farol-list">
            {retFarol.map((r) => (
              <li
                key={`r-${r.tecnico}`}
                className={`iat-farol-row${r.destaqueMax ? " is-destaque" : ""}`}
              >
                <FarolDot nivel={r.nivel} />
                <div className="iat-farol-meta">
                  <strong>{r.tecnico}</strong>
                  {r.destaqueMax ? (
                    <span className="iat-farol-tag">mais retornos</span>
                  ) : null}
                </div>
                <span className="iat-farol-val">
                  {r.taxa === null
                    ? `${fmtNum(r.numerador)} · sem dados`
                    : `${fmtPct(r.taxa)} · ${fmtNum(r.numerador)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="painel-block iat-resumo-block" aria-labelledby="chart-prod">
        <div className="painel-block-head">
          <h2 id="chart-prod">Produtividade mensal TCI</h2>
          <span>meses do ano · produtivas</span>
        </div>
        <SparkLine points={chartPoints} />
      </section>

      <section className="painel-block iat-resumo-block" aria-labelledby="tend-tech">
        <div className="painel-block-head">
          <h2 id="tend-tech">Tendência por técnico</h2>
          <span>
            {cmp.atual && cmp.anterior
              ? `${labelYmCurto(cmp.atual)} vs ${labelYmCurto(cmp.anterior)}`
              : "sem dados"}
          </span>
        </div>
        {tendencias.length === 0 ? (
          <p className="painel-foot" style={{ padding: "1rem" }}>
            sem dados
          </p>
        ) : (
          <ul className="iat-farol-list iat-tend-list">
            {tendencias.map((t) => (
              <li key={`t-${t.tecnico}`} className="iat-farol-row">
                <span
                  className={`iat-tend-arrow iat-tend-${t.direcao}`}
                  aria-label={t.direcao}
                >
                  {t.direcao === "alta"
                    ? "▲"
                    : t.direcao === "baixa"
                      ? "▼"
                      : t.direcao === "estavel"
                        ? "●"
                        : "—"}
                </span>
                <div className="iat-farol-meta">
                  <strong>{t.tecnico}</strong>
                </div>
                <span className="iat-farol-val">
                  {t.atual === null ? "sem dados" : fmtNum(t.atual)}
                  {" / "}
                  {t.anterior === null ? "sem dados" : fmtNum(t.anterior)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
