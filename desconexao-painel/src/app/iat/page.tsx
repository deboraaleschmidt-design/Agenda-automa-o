"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AuthGate from "../../components/AuthGate";
import HistoricoTecnicoView from "../../components/HistoricoTecnicoView";
import IatResumoView from "../../components/IatResumoView";
import PeriodoVisaoSelector from "../../components/PeriodoVisaoSelector";
import PgmView from "../../components/PgmView";
import RetornosView from "../../components/RetornosView";
import TemaSubNav, { type IatAba } from "../../components/TemaSubNav";
import TemaTopBar from "../../components/TemaTopBar";
import {
  filterIatBlocks,
  type IatBase,
  type IatPayload,
} from "../../lib/iat-parse";
import { labelPeriodo, normalizeMesParam, unionMeses } from "../../lib/periodo";
import type { PgmPayload } from "../../lib/pgm-parse";

function pct(n: number): string {
  return `${(Math.round(n * 1000) / 10).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function monthLabel(mes: string): string {
  if (mes.trim().toUpperCase() === "TOTAL")
    return "TOTAL · BASE IAT (desde 22/09)";
  if (/^\d{4}$/.test(mes.trim())) return `TOTAL · ${mes.trim()}`;
  return labelPeriodo(mes);
}

function parseAbaParam(raw: string | null): IatAba {
  const s = (raw || "").trim().toLowerCase();
  if (s === "producao" || s === "produção") return "producao";
  if (s === "retornos") return "retornos";
  if (s === "pgm" || s === "pgm-iat") return "pgm";
  if (s === "historico-tecnico" || s === "historico") return "historico-tecnico";
  // Sem ?aba= ou resumo → Resumo (página padrão do IAT)
  return "resumo";
}

function IatInner() {
  const [data, setData] = useState<IatPayload | null>(null);
  const [pgmData, setPgmData] = useState<PgmPayload | null>(null);
  const [extraMeses, setExtraMeses] = useState<string[]>([]);
  const [aba, setAba] = useState<IatAba>("resumo");
  const [base, setBase] = useState<IatBase>("TOTAL");
  const [mes, setMes] = useState("TOTAL");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const reqSeq = useRef(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mesQ = params.get("mes")?.trim();
    if (mesQ) setMes(normalizeMesParam(mesQ));
    setAba(parseAbaParam(params.get("aba")));
    setReady(true);
  }, []);

  const mergeExtraMeses = useCallback((meses: string[]) => {
    setExtraMeses((prev) => unionMeses(prev, meses));
  }, []);

  const loadIat = useCallback(async (m: string, refresh = false) => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    try {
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
      const payload = (await res.json()) as IatPayload;
      if (seq !== reqSeq.current) return;
      setData(payload);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setData(null);
      setError(e instanceof Error ? e.message : "Falha");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  const loadPgm = useCallback(async (m: string, refresh = false) => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ tema: "iat", mes: m });
      if (refresh) q.set("refresh", "1");
      const res = await fetch(`/api/pgm?${q}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(body?.message || `HTTP ${res.status}`);
      }
      const payload = (await res.json()) as PgmPayload;
      if (seq !== reqSeq.current) return;
      setPgmData(payload);
      if (payload.meses_disponiveis?.length) {
        setExtraMeses((prev) => unionMeses(prev, payload.meses_disponiveis));
      }
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setPgmData(null);
      setError(e instanceof Error ? e.message : "Falha");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    url.searchParams.set("mes", mes);
    if (aba === "resumo") url.searchParams.delete("aba");
    else url.searchParams.set("aba", aba);
    window.history.replaceState({}, "", url.toString());

    if (aba === "producao") {
      void loadIat(mes, false);
    } else if (aba === "pgm") {
      void loadPgm(mes, false);
    }
  }, [aba, loadIat, loadPgm, mes, ready]);

  const handleSync = () => {
    if (aba === "producao") {
      void loadIat(mes, true);
    } else if (aba === "pgm") {
      void loadPgm(mes, true);
    } else {
      setRefreshSignal((s) => s + 1);
    }
  };

  const mesesDisponiveis = useMemo(
    () =>
      unionMeses(
        data?.meses_disponiveis || [],
        pgmData?.meses_disponiveis || [],
        extraMeses,
      ),
    [data?.meses_disponiveis, pgmData?.meses_disponiveis, extraMeses],
  );

  const blocos = useMemo(
    () => filterIatBlocks(data?.blocos || [], base),
    [data, base],
  );
  const resumo = (data?.resumo || []).find((r) =>
    base === "TOTAL"
      ? r.base === "TOTAL"
      : r.base === base || (base === "PORTO ALEGRE" && r.base.includes("PORTO")),
  );
  const ranking = useMemo(() => {
    const list = data?.ranking || [];
    if (base === "TOTAL") return list;
    return list.filter((r) => r.base === base);
  }, [data, base]);
  const maxRank = Math.max(1, ...ranking.map((r) => r.produtivas));

  const ok = data?.painel_ok.resumo;
  const okTechs = (data?.painel_ok.tecnicos || []).filter((t) =>
    base === "TOTAL"
      ? true
      : t.base === base || (base === "PORTO ALEGRE" && t.base.includes("PORTO")),
  );
  const gabriel = (data?.equipe || []).find((e) =>
    e.nome.toUpperCase().includes("GABRIEL"),
  );

  const activeFechadoLink =
    aba === "pgm" ? pgmData?.fechado_link : data?.fechado_link;
  const activeFechadoNome =
    aba === "pgm" ? pgmData?.fechado_nome : data?.fechado_nome;

  const abaLabel =
    aba === "resumo"
      ? "Resumo"
      : aba === "producao"
        ? "Produção"
        : aba === "pgm"
          ? "PGM IAT"
          : aba === "retornos"
            ? "Retornos"
            : "Histórico Técnico";

  return (
    <div className="painel-page painel-ops">
      <div
        className={
          data?.fonte === "sheets" || aba !== "producao"
            ? "live-banner"
            : "demo-banner"
        }
        role="status"
      >
        {aba === "producao"
          ? data?.fonte === "sheets"
            ? `AO VIVO · T.ESTRATÉGICO · IAT (${data.fonte_planilha === "fechado" ? "FECHADO" : "TESTE ao vivo"})`
            : data?.mensagem || "Aguardando Sheets / D-1"
          : `AO VIVO · T.ESTRATÉGICO · IAT · ${abaLabel}`}
      </div>
      <header className="painel-header">
        <div className="container painel-header-inner">
          <div className="painel-identity">
            <a className="brand" href="/">
              T.ESTRATÉGICO
            </a>
            <span className="empresa">
              <strong>IAT</strong> · operacional
            </span>
            <TemaTopBar
              temaAtivo="iat"
              mes={mes}
              fechadoLink={activeFechadoLink}
              fechadoNome={activeFechadoNome}
            />
          </div>
          <div className="painel-controls">
            <PeriodoVisaoSelector
              value={mes}
              mesesDisponiveis={mesesDisponiveis}
              onChange={setMes}
            />
            {aba === "producao" || aba === "resumo" ? (
              <label className="field-month">
                Cluster
                <select
                  aria-label="Filtrar cluster"
                  value={base}
                  onChange={(e) => setBase(e.target.value as IatBase)}
                >
                  <option value="TOTAL">Total</option>
                  <option value="PORTO ALEGRE">Cluster Porto Alegre</option>
                  <option value="CANOAS">Cluster Canoas</option>
                </select>
              </label>
            ) : null}
            <button
              className="btn btn-primary btn-sm"
              type="button"
              disabled={loading}
              onClick={handleSync}
            >
              Sincronizar
            </button>
          </div>
        </div>
      </header>

      <main className="painel-main">
        <div className="container">
          <TemaSubNav tema="iat" abaAtiva={aba} onSelect={setAba} />

          {aba === "resumo" ? (
            <IatResumoView
              mes={mes}
              base={base}
              onMesesDisponiveis={mergeExtraMeses}
              refreshSignal={refreshSignal}
            />
          ) : aba === "retornos" ? (
            <RetornosView
              mes={mes}
              onMesesDisponiveis={mergeExtraMeses}
              refreshSignal={refreshSignal}
            />
          ) : aba === "pgm" ? (
            <PgmView data={pgmData} loading={loading} error={error} />
          ) : aba === "historico-tecnico" ? (
            <HistoricoTecnicoView
              mes={mes}
              onMesesDisponiveis={mergeExtraMeses}
              refreshSignal={refreshSignal}
            />
          ) : (
            <>
              <div className="ops-lead reveal">
                <div>
                  <p className="ops-kicker">
                    Leitura só ·{" "}
                    {data?.fonte_planilha === "fechado"
                      ? `FECHADO (${data?.fechado_nome || "Arquivo"})`
                      : "TESTE ao vivo · BASE IAT"}
                    {data?.dados_ate_br
                      ? ` · dados até ${data.dados_ate_br}`
                      : ""}
                  </p>
                  <h1 className="ops-title">{monthLabel(mes)}</h1>
                  <p className="ops-sub">{data?.titulo || "—"}</p>
                </div>
                {gabriel ? (
                  <p className="ops-note" role="note">
                    EQUIPE · Gabriel: <strong>{gabriel.tipo}</strong> ·{" "}
                    {gabriel.base}
                  </p>
                ) : null}
              </div>

              {error ? <p className="banner-error">{error}</p> : null}
              {data && data.status !== "ok" && data.mensagem ? (
                <div className="conferir-banner" role="alert">
                  <strong>Sem dados:</strong> {data.mensagem}
                </div>
              ) : null}

              <section className="kpi-grid kpi-grid-ops" aria-label="Resumo IAT">
                <article className="kpi kpi-hero reveal">
                  <div className="kpi-label">Produtivas</div>
                  <div className="kpi-value">{resumo?.produtivas ?? "—"}</div>
                  <div className="kpi-hint">contrato · BASE · {base}</div>
                </article>
                <article className="kpi reveal reveal-delay-1">
                  <div className="kpi-label">Improdutivas</div>
                  <div className="kpi-value">{resumo?.improdutivas ?? "—"}</div>
                  <div className="kpi-hint">BASE IAT</div>
                </article>
                <article className="kpi reveal reveal-delay-2">
                  <div className="kpi-label">Contratos</div>
                  <div className="kpi-value">
                    {resumo?.total_contratos ?? "—"}
                  </div>
                  <div className="kpi-hint">prod + improd</div>
                </article>
                <article className="kpi reveal reveal-delay-3">
                  <div className="kpi-label">% Painel</div>
                  <div className="kpi-value">
                    {resumo ? pct(resumo.pct_produtivas) : "—"}
                  </div>
                  <div className="kpi-hint">OK ÷ (OK + improd)</div>
                </article>
              </section>

              <section className="painel-block" aria-labelledby="rank-iat">
                <div className="painel-block-head">
                  <h2 id="rank-iat">Ranking · produtivas</h2>
                  <span>maior → menor · BASE IAT</span>
                </div>
                <div className="rank-list">
                  {ranking.length === 0 ? (
                    <p className="painel-foot" style={{ padding: "1rem" }}>
                      Sem ranking para {monthLabel(mes)}.
                    </p>
                  ) : (
                    ranking.map((r, i) => (
                      <div className="rank-row" key={`${r.base}-${r.tecnico}`}>
                        <span className="rank-pos">{i + 1}</span>
                        <div className="rank-meta">
                          <strong>{r.tecnico}</strong>
                          <span className="sub">
                            {r.base} · improd {r.improdutivas}
                          </span>
                        </div>
                        <div className="rank-bar-track">
                          <div
                            className="rank-bar"
                            style={{
                              width: `${Math.max(4, Math.round((r.produtivas / maxRank) * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="rank-vol">{r.produtivas}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {blocos.map((b) => {
                const maxCell = Math.max(
                  1,
                  ...b.tecnicos.flatMap((t) => t.dias),
                );
                return (
                  <section
                    className="painel-block"
                    key={`${b.kind}-${b.base}`}
                    aria-label={`${b.kind} ${b.base}`}
                  >
                    <div className="painel-block-head">
                      <h2>
                        {b.kind === "produtivas" ? "Produtivas" : "Improdutivas"}{" "}
                        · {b.base}
                      </h2>
                      <span>dia × técnico · BASE IAT</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Técnico</th>
                            {b.diasHeader.map((d, ci) => (
                              <th key={d}>
                                {d}
                                {b.diasSemanaHeader?.[ci] ? (
                                  <span className="sub">
                                    {b.diasSemanaHeader[ci]}
                                  </span>
                                ) : null}
                              </th>
                            ))}
                            <th>TOTAL</th>
                          </tr>
                        </thead>
                        <tbody>
                          {b.tecnicos.map((t) => (
                            <tr key={t.tecnico}>
                              <td>{t.tecnico}</td>
                              {b.diasHeader.map((_, i) => {
                                const n = t.dias[i] ?? 0;
                                const hot = n > 0 && n >= maxCell * 0.6;
                                return (
                                  <td
                                    key={`${t.tecnico}-${i}`}
                                    className={hot ? "cell-hot" : undefined}
                                  >
                                    {n}
                                  </td>
                                );
                              })}
                              <td>{t.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}

              <section className="painel-block" aria-labelledby="ok-title">
                <div className="painel-block-head">
                  <h2 id="ok-title">PAINEL OK</h2>
                  <span>calculado da BASE · vivo</span>
                </div>
                {ok ? (
                  <>
                    <p className="painel-foot" style={{ padding: "0 1rem" }}>
                      {ok.periodo_nota}
                    </p>
                    <section className="kpi-grid" style={{ padding: "1rem" }}>
                      <article className="kpi">
                        <div className="kpi-label">Contratos OK</div>
                        <div className="kpi-value">{ok.contratos_ok.total}</div>
                        <div className="kpi-hint">
                          C {ok.contratos_ok.canoas} · POA {ok.contratos_ok.poa}
                        </div>
                      </article>
                      <article className="kpi">
                        <div className="kpi-label">Improdutivas</div>
                        <div className="kpi-value">{ok.improdutivas.total}</div>
                        <div className="kpi-hint">
                          C {ok.improdutivas.canoas} · POA {ok.improdutivas.poa}
                        </div>
                      </article>
                      <article className="kpi">
                        <div className="kpi-label">% Painel</div>
                        <div className="kpi-value">
                          {pct(ok.pct_painel.total)}
                        </div>
                        <div className="kpi-hint">
                          C {pct(ok.pct_painel.canoas)} · POA{" "}
                          {pct(ok.pct_painel.poa)}
                        </div>
                      </article>
                      <article className="kpi">
                        <div className="kpi-label">Adesão / Migração</div>
                        <div className="kpi-value">
                          {ok.adesao_ok}/{ok.migracao_ok}
                        </div>
                        <div className="kpi-hint">tarefas nos OK</div>
                      </article>
                    </section>
                    {ok.ofensor ? (
                      <p
                        className="ops-note"
                        style={{ margin: "0 1rem 0.35rem" }}
                      >
                        Ofensor geral: {ok.ofensor}
                        {ok.ofensor_canoas || ok.ofensor_poa ? (
                          <span className="sub">
                            {" "}
                            · Canoas {ok.ofensor_canoas || "—"} · POA{" "}
                            {ok.ofensor_poa || "—"}
                          </span>
                        ) : null}
                      </p>
                    ) : null}

                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.5rem" }}
                    >
                      <h2>Casa × Prédio</h2>
                      <span>Complemento do endereço</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Indicador</th>
                            <th>Canoas</th>
                            <th>Porto Alegre</th>
                            <th>TOTAL</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(
                            [
                              ["OK — Casa", ok.casa_predio.ok_casa],
                              ["OK — Prédio", ok.casa_predio.ok_predio],
                              ["OK — não inf. / outro", ok.casa_predio.ok_ni],
                              ["Improd — Casa", ok.casa_predio.imp_casa],
                              ["Improd — Prédio", ok.casa_predio.imp_predio],
                              [
                                "Improd — não inf. / outro",
                                ok.casa_predio.imp_ni,
                              ],
                            ] as const
                          ).map(([label, row]) => (
                            <tr key={label}>
                              <td>{label}</td>
                              <td>{row.canoas}</td>
                              <td>{row.poa}</td>
                              <td>{row.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.75rem" }}
                    >
                      <h2>Adesão — códigos (contratos OK)</h2>
                      <span>{ok.adesao_ok} tarefas</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Cód.</th>
                            <th>Descrição</th>
                            <th>Canoas</th>
                            <th>POA</th>
                            <th>Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ok.adesao_codigos.map((r) => (
                            <tr key={`ad-${r.codigo}`}>
                              <td>{r.codigo}</td>
                              <td>{r.descricao}</td>
                              <td>{r.canoas}</td>
                              <td>{r.poa}</td>
                              <td>{r.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.5rem" }}
                    >
                      <h2>Improdutivas da Adesão</h2>
                      <span>
                        {ok.improdutivas_adesao.total} contratos · ofensor 1ª
                        linha
                      </span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Cód.</th>
                            <th>Descrição</th>
                            <th>Canoas</th>
                            <th>POA</th>
                            <th>Total</th>
                            <th>Tipo pendência</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ok.adesao_improd_codigos.map((r) => (
                            <tr key={`adi-${r.codigo}`}>
                              <td>{r.codigo}</td>
                              <td>{r.descricao}</td>
                              <td>{r.canoas}</td>
                              <td>{r.poa}</td>
                              <td>{r.total}</td>
                              <td>{r.tipo_pendencia || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.75rem" }}
                    >
                      <h2>Migração — códigos (contratos OK)</h2>
                      <span>{ok.migracao_ok} tarefas</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Cód.</th>
                            <th>Descrição</th>
                            <th>Canoas</th>
                            <th>POA</th>
                            <th>Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ok.migracao_codigos.map((r) => (
                            <tr key={`mg-${r.codigo}`}>
                              <td>{r.codigo}</td>
                              <td>{r.descricao}</td>
                              <td>{r.canoas}</td>
                              <td>{r.poa}</td>
                              <td>{r.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.5rem" }}
                    >
                      <h2>Improdutivas da Migração</h2>
                      <span>{ok.improdutivas_migracao.total} contratos</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Cód.</th>
                            <th>Descrição</th>
                            <th>Canoas</th>
                            <th>POA</th>
                            <th>Total</th>
                            <th>Tipo pendência</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ok.migracao_improd_codigos.length === 0 ? (
                            <tr>
                              <td colSpan={6}>
                                Nenhuma improdutiva de migração
                              </td>
                            </tr>
                          ) : (
                            ok.migracao_improd_codigos.map((r) => (
                              <tr key={`mgi-${r.codigo}`}>
                                <td>{r.codigo}</td>
                                <td>{r.descricao}</td>
                                <td>{r.canoas}</td>
                                <td>{r.poa}</td>
                                <td>{r.total}</td>
                                <td>{r.tipo_pendencia || "—"}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div
                      className="painel-block-head"
                      style={{ marginTop: "0.75rem" }}
                    >
                      <h2>Por técnico</h2>
                      <span>ranking por Contratos OK</span>
                    </div>
                    <div className="table-wrap">
                      <table className="data compact">
                        <thead>
                          <tr>
                            <th>Pos.</th>
                            <th>Técnico</th>
                            <th>Base</th>
                            <th>Vínculo</th>
                            <th>OK</th>
                            <th>Improd</th>
                            <th>%</th>
                            <th>Adesão</th>
                            <th>Migração</th>
                            <th>OK casa/prédio/ni</th>
                          </tr>
                        </thead>
                        <tbody>
                          {okTechs.map((t) => (
                            <tr key={`${t.base}-${t.login || t.tecnico}`}>
                              <td>{t.pos}</td>
                              <td>{t.tecnico}</td>
                              <td>{t.base}</td>
                              <td>{t.vinculo}</td>
                              <td>{t.contratos_ok}</td>
                              <td>{t.improdutivas}</td>
                              <td>{pct(t.pct_painel)}</td>
                              <td>{t.adesao}</td>
                              <td>{t.migracao}</td>
                              <td>
                                {t.ok_casa}/{t.ok_predio}/{t.ok_ni}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {(data?.painel_ok.irreprodutiveis || []).length > 0 ? (
                      <p
                        className="painel-foot"
                        style={{ padding: "0.75rem 1rem" }}
                      >
                        Limites vs aba estática:{" "}
                        {(data?.painel_ok.irreprodutiveis || []).join(" · ")}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="painel-foot" style={{ padding: "1rem" }}>
                    PAINEL OK sem dados legíveis.
                  </p>
                )}
              </section>
            </>
          )}

          <div className="painel-foot">
            <p>
              IAT · atualizado{" "}
              {data?.atualizado_em
                ? new Date(data.atualizado_em).toLocaleString("pt-BR")
                : "—"}
            </p>
            <a href="/">← Segmentos</a>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function IatPage() {
  return (
    <AuthGate>
      <IatInner />
    </AuthGate>
  );
}
