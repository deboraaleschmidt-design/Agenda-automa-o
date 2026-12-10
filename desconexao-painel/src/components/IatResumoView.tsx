"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDesligado } from "../lib/iat-desligados";
import type { IatBase, IatPayload } from "../lib/iat-parse";
import {
  anexarDiasTrabalhados,
  anoDaSerie,
  buildMediaCartao,
  buildMediaPorTecnicoRows,
  bundleFromRanking,
  comProducaoNoPeriodo,
  dedupeMeses,
  diasTrabalhadosPorTecnico,
  farolImprodutivas,
  farolProducao,
  farolRetornos,
  fmtNum,
  fmtPct,
  labelYmCurto,
  mesEmAndamento,
  mesesComparacao,
  mesesDoAno,
  statsFromRanking,
  tendenciaProd,
  type FarolNivel,
  type MesAtividadeStats,
  type MesTechBundle,
  type MetricCell,
  type TechProducao,
  type TendenciaDir,
} from "../lib/iat-resumo";
import { labelPeriodo, ymMatchesPeriodo } from "../lib/periodo";
import {
  buildOfensorResumo,
  mesOfRetorno,
  type RetornoLinha,
  type RetornosPayload,
} from "../lib/retornos-parse";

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
  const byBase =
    base === "TOTAL"
      ? list
      : list.filter(
          (r) =>
            r.base === base ||
            (base === "PORTO ALEGRE" &&
              r.base.toUpperCase().includes("PORTO")),
        );
  return comProducaoNoPeriodo(byBase);
}

function filterRetornosMes(lines: RetornoLinha[], mes: string): RetornoLinha[] {
  return lines.filter((l) => {
    const ym = mesOfRetorno(l);
    if (!ym) return mes.trim().toUpperCase() === "TOTAL";
    return ymMatchesPeriodo(ym, mes);
  });
}

function clusterLabel(base: IatBase): string {
  if (base === "CANOAS") return "Cluster Canoas";
  if (base === "PORTO ALEGRE") return "Cluster Porto Alegre";
  return "Total";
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

function DesligadoTag({ nome }: { nome: string }) {
  if (!isDesligado(nome)) return null;
  return <span className="iat-farol-tag is-desligado">desligado</span>;
}

function SparkLine({
  points,
}: {
  points: Array<{ ym: string; label: string; value: number | null }>;
}) {
  const unique = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof points = [];
    for (const p of points) {
      if (seen.has(p.ym)) continue;
      seen.add(p.ym);
      out.push(p);
    }
    return out;
  }, [points]);

  const vals = unique
    .map((p) => p.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length === 0) {
    return <p className="painel-foot">sem dados</p>;
  }
  const max = Math.max(...vals, 1);
  const w = Math.max(280, unique.length * 48);
  const h = 120;
  const pad = 16;
  const coords = unique.map((p, i) => {
    const x = pad + (i * (w - pad * 2)) / Math.max(unique.length - 1, 1);
    const y =
      p.value === null
        ? null
        : h - pad - (p.value / max) * (h - pad * 2);
    return { ...p, x, y };
  });
  const path = coords
    .filter((c) => c.y !== null)
    .map(
      (c, i) =>
        `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${(c.y as number).toFixed(1)}`,
    )
    .join(" ");

  return (
    <div
      className="iat-resumo-chart"
      role="img"
      aria-label="Produtividade mensal TCI"
    >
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
        {unique.map((p) => (
          <span key={p.ym}>
            {p.label}
            <em>{p.value === null ? "sem dados" : fmtNum(p.value)}</em>
          </span>
        ))}
      </div>
    </div>
  );
}

function tendGlyph(dir: TendenciaDir): string {
  if (dir === "alta") return "▲";
  if (dir === "baixa") return "▼";
  if (dir === "estavel") return "●";
  if (dir === "parcial") return "◐";
  return "—";
}

function MetricCellView({ cell }: { cell: MetricCell }) {
  return (
    <div className="iat-media-tech-metric">
      <div className="iat-media-tech-metric-main">
        <FarolDot nivel={cell.nivel} />
        <span className="iat-media-tech-mes">
          {cell.mes === null ? "sem dados" : fmtNum(cell.mes)}
        </span>
        <span
          className={`iat-tend-arrow iat-tend-${cell.direcao}`}
          aria-label={cell.direcao}
        >
          {tendGlyph(cell.direcao)}
        </span>
      </div>
      <div className="iat-media-tech-ano">
        ano: {cell.ano === null ? "sem dados" : fmtNum(cell.ano)}
        {cell.variacao !== null ? (
          <>
            {" · "}
            <span className={`iat-tend-${cell.direcao}`}>
              {cell.variacao > 0 ? "+" : ""}
              {fmtNum(cell.variacao)}
            </span>
          </>
        ) : null}
      </div>
      {cell.rotulo ? (
        <span className="iat-farol-tag is-alerta">{cell.rotulo}</span>
      ) : null}
      {cell.direcao === "parcial" ? (
        <span className="iat-farol-tag is-parcial">parcial</span>
      ) : null}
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
  /** Payload do mês da tendência quando o filtro não é YYYY-MM (TOTAL/ano). */
  const [trendAtualData, setTrendAtualData] = useState<IatPayload | null>(null);
  const [prevData, setPrevData] = useState<IatPayload | null>(null);
  const [series, setSeries] = useState<MesAtividadeStats[]>([]);
  const [bundles, setBundles] = useState<MesTechBundle[]>([]);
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

        const mesesUnion = dedupeMeses([
          ...(iat.meses_disponiveis || []),
          ...(ret.meses_disponiveis || []),
        ]);
        if (onMesesDisponiveis && mesesUnion.length) {
          onMesesDisponiveis(mesesUnion);
        }

        const cmp = mesesComparacao(mes, mesesUnion);

        // Tendência: mês de referência (em TOTAL/ano ≠ filtro) + anterior
        if (cmp.atual && cmp.atual !== mes) {
          try {
            const cur = await loadIat(cmp.atual, false);
            if (seq !== reqSeq.current) return;
            setTrendAtualData(cur);
          } catch {
            if (seq !== reqSeq.current) return;
            setTrendAtualData(null);
          }
        } else {
          setTrendAtualData(null);
        }

        if (cmp.anterior) {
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
          const allRetLines = [
            ...(ret.com_historico || []),
            ...(ret.sem_historico || []),
          ];
          const mensais = await Promise.all(
            yms.map(async (ym) => {
              try {
                const payload = await loadIat(ym, false);
                const rankRaw = filterRanking(payload.ranking, base);
                const dias = diasTrabalhadosPorTecnico(payload.blocos, base);
                const rank = anexarDiasTrabalhados(rankRaw, dias);
                const retYm = filterRetornosMes(allRetLines, ym);
                const ofensor = buildOfensorResumo(retYm)
                  .ofensor_pai.filter((o) => {
                    const u = String(o.label || "").toUpperCase();
                    return o.label && !u.includes("SEM HIST");
                  })
                  .map((o) => ({ tecnico: o.label, retornos: o.retornos }));
                return bundleFromRanking(
                  ym,
                  rank,
                  ofensor,
                  ret.status === "ok" && retYm.length > 0,
                );
              } catch {
                return {
                  ym,
                  stats: {
                    ym,
                    nTecnicos: 0,
                    sumProdutivas: 0,
                    sumImprodutivas: 0,
                    sumRetornos: null,
                    mediaDiasTrabalhados: null,
                  },
                  techs: [],
                } satisfies MesTechBundle;
              }
            }),
          );
          if (seq !== reqSeq.current) return;
          const seen = new Set<string>();
          const unique: MesTechBundle[] = [];
          for (const row of mensais) {
            if (seen.has(row.ym)) continue;
            seen.add(row.ym);
            unique.push(row);
          }
          setBundles(unique);
          setSeries(unique.map((b) => b.stats));
        } else {
          setSeries([]);
          setBundles([]);
        }
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setData(null);
        setTrendAtualData(null);
        setRetornos(null);
        setPrevData(null);
        setSeries([]);
        setBundles([]);
        setError(e instanceof Error ? e.message : "Falha");
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    })();
  }, [base, loadIat, loadRetornos, mes, onMesesDisponiveis, refreshSignal]);

  const ranking = useMemo(() => {
    const raw = filterRanking(data?.ranking, base);
    const dias = diasTrabalhadosPorTecnico(data?.blocos, base);
    return anexarDiasTrabalhados(raw, dias);
  }, [data, base]);

  const rankingTendencia = useMemo(() => {
    const src = trendAtualData || data;
    const raw = filterRanking(src?.ranking, base);
    const dias = diasTrabalhadosPorTecnico(src?.blocos, base);
    return anexarDiasTrabalhados(raw, dias);
  }, [trendAtualData, data, base]);

  const rankingPrev = useMemo(() => {
    const raw = filterRanking(prevData?.ranking, base);
    const dias = diasTrabalhadosPorTecnico(prevData?.blocos, base);
    return anexarDiasTrabalhados(raw, dias);
  }, [prevData, base]);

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

  const periodoTemRetornos =
    retornos?.status === "ok" && retFiltered.length > 0;

  const retFarol = useMemo(
    () =>
      farolRetornos(ranking, ofensorPai, {
        periodoTemRetornosNaFonte: periodoTemRetornos,
      }),
    [ranking, ofensorPai, periodoTemRetornos],
  );

  const cmp = useMemo(
    () =>
      mesesComparacao(
        mes,
        dedupeMeses([
          ...(data?.meses_disponiveis || []),
          ...(retornos?.meses_disponiveis || []),
        ]),
      ),
    [mes, data, retornos],
  );

  const parcial = mesEmAndamento(cmp.atual);

  const tendencias = useMemo(
    () =>
      tendenciaProd(rankingTendencia, prevData ? rankingPrev : null, {
        mesParcial: parcial,
      }),
    [rankingTendencia, rankingPrev, prevData, parcial],
  );

  const mediaProd =
    prodFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe ?? null;

  const chartPoints = series.map((s) => ({
    ym: s.ym,
    label: labelYmCurto(s.ym),
    value: s.nTecnicos > 0 ? s.sumProdutivas : null,
  }));

  /** Mês de referência dos cartões: filtro YYYY-MM ou último mês da tendência. */
  const ymCartao = useMemo(() => {
    if (/^\d{4}-\d{2}$/.test(mes.trim())) return mes.trim();
    return cmp.atual;
  }, [mes, cmp.atual]);

  const mesStatsCartao = useMemo(() => {
    if (!ymCartao) return null;
    const fromSeries = series.find((s) => s.ym === ymCartao);
    if (fromSeries && fromSeries.nTecnicos > 0) return fromSeries;
    // Fallback: ranking do filtro atual
    return statsFromRanking(
      ymCartao,
      ranking,
      ofensorPai,
      periodoTemRetornos,
    );
  }, [ymCartao, series, ranking, ofensorPai, periodoTemRetornos]);

  const cartoesMedia = useMemo(() => {
    const mesParcial = mesEmAndamento(ymCartao);
    return (
      ["produtivas", "improdutivas", "retornos"] as const
    ).map((kind) =>
      buildMediaCartao(kind, mesStatsCartao, series, { mesParcial }),
    );
  }, [ymCartao, mesStatsCartao, series]);

  const tabelaMediaTecnicos = useMemo(() => {
    if (!ymCartao) return [];
    return buildMediaPorTecnicoRows(ymCartao, bundles, {
      mesParcial: mesEmAndamento(ymCartao),
    });
  }, [ymCartao, bundles]);

  return (
    <div className="iat-resumo">
      <div className="ops-lead reveal iat-resumo-lead">
        <div>
          <p className="ops-kicker">Resumo IAT · faróis da equipe</p>
          <h1 className="ops-title">{labelPeriodo(mes)}</h1>
          <p className="ops-sub">
            {clusterLabel(base)}
            {cmp.atual
              ? ` · tendência ${labelYmCurto(cmp.atual)}${
                  cmp.anterior ? ` vs ${labelYmCurto(cmp.anterior)}` : ""
                }${parcial ? " · parcial" : ""}`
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

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="chart-prod"
      >
        <div className="painel-block-head">
          <h2 id="chart-prod">Produtividade mensal TCI</h2>
          <span>meses do ano · produtivas</span>
        </div>
        <SparkLine points={chartPoints} />
      </section>

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="medias-mes"
      >
        <div className="painel-block-head">
          <h2 id="medias-mes">Média de atividade por técnico no mês</h2>
          <span>
            {ymCartao ? labelYmCurto(ymCartao) : "sem dados"}
            {mesEmAndamento(ymCartao) ? " · parcial (média/dia)" : ""}
            {" · vs média dos meses fechados do ano"}
          </span>
        </div>
        <div className="iat-media-cards" role="list">
          {cartoesMedia.map((c) => (
            <article
              key={c.kind}
              className={`iat-media-card iat-media-${c.nivel}`}
              role="listitem"
            >
              <div className="iat-media-card-top">
                <FarolDot nivel={c.nivel} />
                <span className="iat-media-card-label">{c.label}</span>
                <span
                  className={`iat-tend-arrow iat-tend-${c.direcao}`}
                  aria-label={c.direcao}
                >
                  {tendGlyph(c.direcao)}
                </span>
              </div>
              <div className="iat-media-card-value">
                {c.mediaMes === null ? "sem dados" : fmtNum(c.mediaMes)}
              </div>
              <div className="iat-media-card-ref">
                ano (fechados):{" "}
                {c.mediaAno === null ? "sem dados" : fmtNum(c.mediaAno)}
                {c.variacao !== null ? (
                  <>
                    {" · "}
                    <span className={`iat-tend-${c.direcao}`}>
                      {c.variacao > 0 ? "+" : ""}
                      {fmtNum(c.variacao)}
                    </span>
                  </>
                ) : null}
              </div>
              {c.rotulo ? (
                <span className="iat-farol-tag is-alerta">{c.rotulo}</span>
              ) : null}
              {c.direcao === "parcial" ? (
                <span className="iat-farol-tag is-parcial">parcial</span>
              ) : null}
            </article>
          ))}
        </div>
      </section>

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="media-por-tecnico"
      >
        <div className="painel-block-head">
          <h2 id="media-por-tecnico">Média por técnico</h2>
          <span>
            {ymCartao ? labelYmCurto(ymCartao) : "sem dados"}
            {mesEmAndamento(ymCartao) ? " · parcial (média/dia)" : ""}
            {" · vs média dele nos meses fechados · farol vs equipe"}
          </span>
        </div>
        {tabelaMediaTecnicos.length === 0 ? (
          <p className="painel-foot" style={{ padding: "1rem" }}>
            sem dados
          </p>
        ) : (
          <div className="table-wrap iat-media-tech-wrap">
            <table className="data compact iat-media-tech-table">
              <thead>
                <tr>
                  <th>Técnico</th>
                  <th>Produtivas</th>
                  <th>Improdutivas</th>
                  <th>Retornos</th>
                </tr>
              </thead>
              <tbody>
                {tabelaMediaTecnicos.map((row) => (
                  <tr key={row.tecnico}>
                    <td>
                      <div className="iat-farol-meta">
                        <strong>{row.tecnico}</strong>
                        <DesligadoTag nome={row.tecnico} />
                      </div>
                    </td>
                    <td>
                      <MetricCellView cell={row.produtivas} />
                    </td>
                    <td>
                      <MetricCellView cell={row.improdutivas} />
                    </td>
                    <td>
                      <MetricCellView cell={row.retornos} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="farol-prod"
      >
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
                  <DesligadoTag nome={r.tecnico} />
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

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="farol-imp"
      >
        <div className="painel-block-head">
          <h2 id="farol-imp">Improdutivas com farol</h2>
          <span>
            média %:{" "}
            {improdFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe !=
            null
              ? fmtPct(
                  improdFarol.find((r) => r.mediaEquipe !== null)!
                    .mediaEquipe,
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
                  <DesligadoTag nome={r.tecnico} />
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

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="farol-ret"
      >
        <div className="painel-block-head">
          <h2 id="farol-ret">Retornos com farol</h2>
          <span>
            média taxa:{" "}
            {!periodoTemRetornos
              ? "sem dados"
              : retFarol.find((r) => r.mediaEquipe !== null)?.mediaEquipe !=
                  null
                ? fmtPct(
                    retFarol.find((r) => r.mediaEquipe !== null)!
                      .mediaEquipe,
                  )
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
                  <DesligadoTag nome={r.tecnico} />
                  {r.destaqueMax ? (
                    <span className="iat-farol-tag">mais retornos</span>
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

      <section
        className="painel-block iat-resumo-block"
        aria-labelledby="tend-tech"
      >
        <div className="painel-block-head">
          <h2 id="tend-tech">Tendência por técnico</h2>
          <span>
            {cmp.atual && cmp.anterior
              ? `${labelYmCurto(cmp.atual)} vs ${labelYmCurto(cmp.anterior)}${
                  parcial ? " · média/dia (parcial)" : ""
                }`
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
                  {tendGlyph(t.direcao)}
                </span>
                <div className="iat-farol-meta">
                  <strong>{t.tecnico}</strong>
                  <DesligadoTag nome={t.tecnico} />
                  {t.direcao === "parcial" ? (
                    <span className="iat-farol-tag is-parcial">parcial</span>
                  ) : null}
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
