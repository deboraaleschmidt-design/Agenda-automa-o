"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadCsv, rowsToCsv } from "../lib/export-csv";
import { labelPeriodo, ymMatchesPeriodo } from "../lib/periodo";
import {
  buildOfensorResumo,
  formatFechamentoLabel,
  mesOfRetorno,
  type RetornoLinha,
  type RetornosPayload,
} from "../lib/retornos-parse";

function filterByMes(lines: RetornoLinha[], mes: string): RetornoLinha[] {
  return lines.filter((l) => {
    const ym = mesOfRetorno(l);
    if (!ym) return mes.trim().toUpperCase() === "TOTAL";
    return ymMatchesPeriodo(ym, mes);
  });
}

type Props = {
  mes: string;
  onMesesDisponiveis?: (meses: string[]) => void;
  refreshSignal?: number;
};

export default function RetornosView({
  mes,
  onMesesDisponiveis,
  refreshSignal = 0,
}: Props) {
  const [data, setData] = useState<RetornosPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeq = useRef(0);

  const load = useCallback(
    async (refresh = false) => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(null);
      try {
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
        const payload = (await res.json()) as RetornosPayload;
        if (seq !== reqSeq.current) return;
        setData(payload);
        if (payload.meses_disponiveis?.length && onMesesDisponiveis) {
          onMesesDisponiveis(payload.meses_disponiveis);
        }
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setData(null);
        setError(e instanceof Error ? e.message : "Falha");
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [onMesesDisponiveis],
  );

  useEffect(() => {
    void load(refreshSignal > 0);
  }, [load, refreshSignal]);

  const com = useMemo(
    () => filterByMes(data?.com_historico || [], mes),
    [data, mes],
  );
  const sem = useMemo(
    () => filterByMes(data?.sem_historico || [], mes),
    [data, mes],
  );
  const filteredAll = useMemo(() => [...com, ...sem], [com, sem]);
  const ofensor = useMemo(
    () => buildOfensorResumo(filteredAll),
    [filteredAll],
  );
  const isTotal = mes.trim().toUpperCase() === "TOTAL";
  const r = data?.resumo;
  const semFonte = !data || data.status !== "ok";

  return (
    <div>
      <div className="ops-lead reveal">
        <div>
          <p className="ops-kicker">
            Retornos acumulado (não retroativo · TESTE ao vivo)
          </p>
          <h2 className="ops-title">{labelPeriodo(mes)}</h2>
          <p className="ops-sub">{data?.titulo || "RETORNOS"}</p>
        </div>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          disabled={!data || loading}
          onClick={() => {
            const lines = [...com, ...sem];
            const csv = rowsToCsv(
              [
                "contrato",
                "n_retorno",
                "data_pai",
                "tecnico_pai",
                "data_retorno",
                "atendimento",
                "tecnico_atendeu",
                "fechamento",
                "grupo",
              ],
              lines.map((l) => [
                l.contrato,
                l.n_retorno,
                l.data_pai,
                l.tecnico_pai,
                l.data_retorno,
                l.data_hora_atendimento,
                l.tecnico_atendeu,
                l.fechamento,
                l.grupo,
              ]),
            );
            downloadCsv(`retornos-${mes}.csv`, csv);
          }}
        >
          Exportar CSV
        </button>
      </div>

      {error ? <p className="banner-error">{error}</p> : null}
      {data && data.status !== "ok" && data.mensagem ? (
        <div className="conferir-banner" role="alert">
          <strong>Sem dados:</strong> {data.mensagem}
        </div>
      ) : null}
      {data?.periodo_nota ? (
        <p className="painel-foot" style={{ marginBottom: "1rem" }}>
          {data.periodo_nota}
        </p>
      ) : null}

      <section className="kpi-grid kpi-grid-ops" aria-label="Resumo retornos">
        <article className="kpi kpi-hero reveal">
          <div className="kpi-label">Retornos</div>
          <div className="kpi-value">
            {semFonte
              ? "—"
              : isTotal
                ? r?.total_retornos ?? "—"
                : com.length + sem.length}
          </div>
        </article>
        <article className="kpi reveal">
          <div className="kpi-label">Contratos</div>
          <div className="kpi-value">
            {semFonte
              ? "—"
              : isTotal
              ? r?.contratos ?? "—"
              : new Set([...com, ...sem].map((l) => l.contrato)).size}
          </div>
        </article>
        <article className="kpi reveal">
          <div className="kpi-label">Com histórico TCI</div>
          <div className="kpi-value">
            {semFonte ? "—" : isTotal ? r?.com_historico ?? "—" : com.length}
          </div>
        </article>
        <article className="kpi reveal">
          <div className="kpi-label">Sem histórico TCI</div>
          <div className="kpi-value">
            {semFonte ? "—" : isTotal ? r?.sem_historico ?? "—" : sem.length}
          </div>
        </article>
      </section>

      {isTotal && r?.texto ? (
        <p className="ops-note" style={{ marginBottom: "1rem" }}>
          {r.texto}
        </p>
      ) : null}

      <section className="painel-block" aria-labelledby="ofensor-title">
        <div className="painel-block-head">
          <h2 id="ofensor-title">Ofensor (resumo)</h2>
          <span>
            {labelPeriodo(mes)} · {filteredAll.length} retornos · fechamento ·
            técnico do pai · quem atendeu
          </span>
        </div>
        <p className="retornos-ofensor-note">
          <strong>SEM HISTÓRICO TCI</strong>: retorno sem instalação concluída
          encontrada na base TCI (início em 22/09) antes do retorno — inclui
          instalações anteriores a 22/09 / outra credenciada ou OS ainda com
          status <em>iniciado</em> na base.
        </p>
        <div className="retornos-ofensor-grid">
          <OfensorTable
            title="Fechamento do retorno"
            unitLabel="códigos"
            rows={ofensor.ofensor_fechamento}
            collapsible
          />
          <OfensorTable
            title="Técnico do pai"
            unitLabel="itens"
            rows={ofensor.ofensor_pai}
          />
          <OfensorTable
            title="Técnico que atendeu"
            unitLabel="técnicos"
            rows={ofensor.ofensor_atendeu}
          />
        </div>
      </section>

      <DetalheBlock
        id="com-hist"
        title={`COM HISTÓRICO TCI · ${com.length} retornos`}
        lines={com}
      />
      <DetalheBlock
        id="sem-hist"
        title={`SEM HISTÓRICO TCI · ${sem.length} retornos`}
        lines={sem}
      />
    </div>
  );
}

function OfensorTable({
  title,
  unitLabel,
  rows,
  collapsible = false,
}: {
  title: string;
  unitLabel: string;
  rows: Array<{ label: string; retornos: number }>;
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const canToggle = collapsible && rows.length > 10;
  const visibleRows = canToggle && !expanded ? rows.slice(0, 10) : rows;
  const total = rows.reduce((acc, r) => acc + r.retornos, 0);

  return (
    <div className="retornos-ofensor-card">
      <div className="retornos-ofensor-head">
        <h3>{title}</h3>
        <div className="retornos-ofensor-meta">
          <span>
            {rows.length} {unitLabel}
          </span>
          {canToggle ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Top 10" : `Ver todos (${rows.length})`}
            </button>
          ) : null}
        </div>
      </div>
      <div className="table-wrap">
        <table className="data compact retornos-ofensor-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Retornos</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={2}>Nenhum retorno no período</td>
              </tr>
            ) : (
              visibleRows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td>{r.retornos}</td>
                </tr>
              ))
            )}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              <tr>
                <td>
                  TOTAL
                  {canToggle && !expanded
                    ? ` (exibindo 10 de ${rows.length})`
                    : ""}
                </td>
                <td>{total}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}

function DetalheBlock({
  id,
  title,
  lines,
}: {
  id: string;
  title: string;
  lines: RetornoLinha[];
}) {
  return (
    <section className="painel-block" aria-labelledby={id}>
      <div className="painel-block-head">
        <h2 id={id}>{title}</h2>
        <span>1 linha por retorno</span>
      </div>
      <div className="table-wrap table-wrap-wide">
        <table className="data compact">
          <thead>
            <tr>
              <th>Contrato</th>
              <th>Nº</th>
              <th>Data pai</th>
              <th>Técnico pai</th>
              <th>Códigos / fech. pai</th>
              <th>Data retorno</th>
              <th>Atendimento</th>
              <th>Quem atendeu</th>
              <th>Fechamento</th>
              <th>Motivo</th>
              <th>Obs.</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={11}>Nenhuma linha</td>
              </tr>
            ) : (
              lines.map((l, i) => (
                <tr key={`${l.contrato}-${l.n_retorno}-${i}`}>
                  <td>{l.contrato}</td>
                  <td>{l.n_retorno}</td>
                  <td>{l.data_pai}</td>
                  <td>{l.tecnico_pai}</td>
                  <td>
                    {l.pai_codigos}
                    {l.pai_fechamento ? ` · ${l.pai_fechamento}` : ""}
                  </td>
                  <td>{l.data_retorno}</td>
                  <td>{l.data_hora_atendimento}</td>
                  <td>{l.tecnico_atendeu}</td>
                  <td>{formatFechamentoLabel(l.fechamento, l.motivo)}</td>
                  <td>{l.motivo || "—"}</td>
                  <td>{l.observacao || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
