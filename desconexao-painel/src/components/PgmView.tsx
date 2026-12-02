"use client";

import { parsePgmDatasA3, type PgmPayload } from "../lib/pgm-parse";
import { labelPeriodo } from "../lib/periodo";

function moneyBr(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

type Props = {
  data: PgmPayload | null;
  loading?: boolean;
  error?: string | null;
};

export default function PgmView({ data, loading, error }: Props) {
  if (error) {
    return <p className="banner-error">{error}</p>;
  }
  if (loading && !data) {
    return <p className="painel-foot">Carregando Pagamento PJ…</p>;
  }
  if (!data) {
    return <p className="painel-foot">Sem dados de Pagamento PJ.</p>;
  }

  const conf = data.conferencia;
  const hasConferir = conf?.status === "conferir";
  const datasParsed = parsePgmDatasA3(data.datas_pagamento || "");

  return (
    <div>
      {data.status !== "ok" && data.mensagem ? (
        <div className="conferir-banner" role="alert">
          <strong>Sem dados:</strong> {data.mensagem}
        </div>
      ) : null}

      {hasConferir ? (
        <div className="conferir-banner" role="alert">
          <p>
            <strong>Conferir</strong> — {conf.mensagem}
          </p>
          {conf.divergencias.length > 0 ? (
            <ul className="ops-note-list">
              {conf.divergencias.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          ) : null}
          {data.fechado_link ? (
            <p style={{ marginTop: "0.45rem" }}>
              <a
                className="fechado-link"
                href={data.fechado_link}
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir FECHADO ({data.fechado_nome || "Arquivo"}) ↗
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="neutra-pay-legend" role="note">
        <p>
          <strong>{data.titulo}</strong> · {labelPeriodo(data.mes)} ·{" "}
          {data.fonte_planilha === "trabalho"
            ? "Mês de trabalho (leitura ao vivo A1:AL)"
            : "Mês fechado / histórico (AM:AX TESTE · conferido com FECHADO)"}
        </p>
        {data.regra ? (
          <p className="neutra-pay-rule">{data.regra}</p>
        ) : null}
        {data.valor_unitario_label && data.valor_unitario_label !== "—" ? (
          <p className="neutra-pay-rule">
            Valor unitário (B4): <strong>{data.valor_unitario_label}</strong>
          </p>
        ) : null}
        {data.datas_pagamento ? (
          <p className="neutra-pay-rule">
            Datas de pagamento (A3): {data.datas_pagamento}
            {datasParsed.q1PagoEm || datasParsed.q2PagoEm
              ? ` (1ª Q: ${datasParsed.q1PagoEm || "—"} · 2ª Q: ${datasParsed.q2PagoEm || "—"})`
              : ""}
          </p>
        ) : null}
        {data.tipos_nota ? (
          <p className="neutra-pay-rule">{data.tipos_nota}</p>
        ) : null}
        {conf?.status === "ok" ? (
          <p className="neutra-pay-rule">{conf.mensagem}</p>
        ) : null}
      </div>

      {data.fonte_planilha === "trabalho" && data.blocos_ao_vivo.length > 0
        ? data.blocos_ao_vivo.map((b, idx) => (
            <section
              key={`${b.titulo}-${idx}`}
              className="painel-block"
              aria-label={b.titulo}
            >
              <div className="painel-block-head">
                <h2>{b.titulo}</h2>
                <span>{b.rows.length} linha(s) · A1:AL</span>
              </div>
              <div className="table-wrap neutra-dia-wrap">
                <table className="data compact neutra-dia-table">
                  <thead>
                    <tr>
                      <th className="neutra-dia-sticky">Técnico</th>
                      {b.diasHeader.map((d, ci) => (
                        <th key={`d-${d}-${ci}`}>
                          <span className="neutra-dia-num">{d}</span>
                          {b.diasSemana[ci] ? (
                            <span className="neutra-dia-wd">
                              {b.diasSemana[ci]}
                            </span>
                          ) : null}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, ri) => (
                      <tr
                        key={`${row.tecnico}-${ri}`}
                        className={row.isTotal ? "neutra-dia-total" : undefined}
                      >
                        <td className="neutra-dia-sticky" title={row.tecnico}>
                          <span className="neutra-dia-nome">{row.tecnico}</span>
                        </td>
                        {b.diasHeader.map((_, ci) => {
                          const v = row.valores[ci] ?? "";
                          return <td key={`${ri}-${ci}`}>{v}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))
        : null}

      {data.resumo_tecnicos.length > 0 || data.fonte_planilha === "am_ax" ? (
        <section className="painel-block" aria-label="Resumo AM:AX por técnico">
          <div className="painel-block-head">
            <h2>Resumo por técnico (AM:AX)</h2>
            <span>
              {conf?.status === "ok"
                ? "Conferido com FECHADO · OK"
                : conf?.status === "conferir"
                  ? "Status: conferir"
                  : `${data.resumo_tecnicos.length} técnico(s)`}
            </span>
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>Técnico</th>
                  <th>Vínculo</th>
                  <th>Base / Área</th>
                  <th>1ª Q (qtd)</th>
                  <th>1ª Q (R$)</th>
                  <th>2ª Q (qtd)</th>
                  <th>2ª Q (R$)</th>
                  <th>Total (qtd)</th>
                  <th>Total (R$)</th>
                </tr>
              </thead>
              <tbody>
                {data.resumo_tecnicos.length === 0 ? (
                  <tr>
                    <td colSpan={9}>
                      Sem registros AM:AX para {labelPeriodo(data.mes)}.
                    </td>
                  </tr>
                ) : (
                  data.resumo_tecnicos.map((t) => (
                    <tr key={t.tecnico}>
                      <td>{t.tecnico}</td>
                      <td>{t.vinculo}</td>
                      <td>{t.base_area}</td>
                      <td>{t.q1_qtd}</td>
                      <td className="money">{moneyBr(t.q1_valor)}</td>
                      <td>{t.q2_qtd}</td>
                      <td className="money">{moneyBr(t.q2_valor)}</td>
                      <td>{t.total_qtd}</td>
                      <td className="money">{moneyBr(t.total_valor)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {data.resumo_tecnicos.length > 0 ? (
                <tfoot>
                  <tr>
                    <td colSpan={3}>TOTAL</td>
                    <td>{data.totais.q1_qtd}</td>
                    <td className="money">{moneyBr(data.totais.q1_valor)}</td>
                    <td>{data.totais.q2_qtd}</td>
                    <td className="money">{moneyBr(data.totais.q2_valor)}</td>
                    <td>{data.totais.total_qtd}</td>
                    <td className="money">
                      {moneyBr(data.totais.total_valor)}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </section>
      ) : null}

      {data.linhas_am_ax.length > 0 && data.fonte_planilha === "am_ax" ? (
        <section className="painel-block" aria-label="Detalhe diário AM:AX">
          <div className="painel-block-head">
            <h2>Detalhe AM:AX ({data.linhas_am_ax.length} linhas)</h2>
            <span>leitura direta da aba</span>
          </div>
          <div className="table-wrap">
            <table className="data compact">
              <thead>
                <tr>
                  <th>Mês</th>
                  <th>Data</th>
                  <th>Quinzena</th>
                  <th>Técnico</th>
                  <th>Base</th>
                  <th>Qtd</th>
                  <th>Unitário</th>
                  <th>Valor</th>
                  <th>Acum. Q</th>
                  <th>Fonte</th>
                </tr>
              </thead>
              <tbody>
                {data.linhas_am_ax.map((l, i) => (
                  <tr key={`${l.tecnico}-${l.data}-${i}`}>
                    <td>{l.mes_aaaamm}</td>
                    <td>{l.data}</td>
                    <td>{l.quinzena}ª</td>
                    <td>{l.tecnico}</td>
                    <td>{l.base_area}</td>
                    <td>{l.qtd}</td>
                    <td className="money">{l.unitario_label}</td>
                    <td className="money">{l.valor_label}</td>
                    <td className="money">{l.acum_quinzena_label}</td>
                    <td className="sub">{l.fonte}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
