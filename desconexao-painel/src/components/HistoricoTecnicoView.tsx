"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  filterCardMes,
  type HistCard,
  type HistTecnicoPayload,
} from "../lib/hist-tecnico-parse";
import { labelPeriodo } from "../lib/periodo";

function foldVinculo(v: string): string {
  return v.toLowerCase().includes("pj") ? "pj" : "clt";
}

type Props = {
  mes: string;
  onMesesDisponiveis?: (meses: string[]) => void;
  refreshSignal?: number;
};

export default function HistoricoTecnicoView({
  mes,
  onMesesDisponiveis,
  refreshSignal = 0,
}: Props) {
  const [data, setData] = useState<HistTecnicoPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeq = useRef(0);

  const load = useCallback(
    async (m: string, refresh = false) => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(null);
      try {
        const q = new URLSearchParams({ mes: m });
        if (refresh) q.set("refresh", "1");
        const res = await fetch(`/api/historico-tecnico?${q}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            message?: string;
          } | null;
          throw new Error(body?.message || `HTTP ${res.status}`);
        }
        const payload = (await res.json()) as HistTecnicoPayload;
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
    void load(mes, refreshSignal > 0);
  }, [load, mes, refreshSignal]);

  const cards = useMemo((): HistCard[] => {
    return (data?.cards || [])
      .map((c) => filterCardMes(c, mes))
      .filter((c) => c.meses.length > 0 || mes.toUpperCase() === "TOTAL");
  }, [data, mes]);

  return (
    <div>
      <div className="ops-lead reveal">
        <div>
          <p className="ops-kicker">
            Leitura só · cards por técnico{" "}
            {data?.fonte_planilha === "fechado"
              ? "· FECHADO"
              : "· TESTE ao vivo"}
          </p>
          <h2 className="ops-title">{labelPeriodo(mes)}</h2>
          <p className="ops-sub">{data?.titulo || "HISTÓRICO TÉCNICO"}</p>
        </div>
        {data?.fechado_link ? (
          <a
            className="fechado-link"
            href={data.fechado_link}
            target="_blank"
            rel="noopener noreferrer"
          >
            {data.fechado_nome
              ? `FECHADO · ${data.fechado_nome}`
              : "Abrir FECHADO"}{" "}
            ↗
          </a>
        ) : null}
      </div>

      {error ? <p className="banner-error">{error}</p> : null}
      {data && data.status !== "ok" && data.mensagem ? (
        <div className="conferir-banner" role="alert">
          <strong>Sem dados:</strong> {data.mensagem}
        </div>
      ) : null}
      {data?.ordem_nota ? (
        <p className="painel-foot" style={{ marginBottom: "1rem" }}>
          {data.ordem_nota}
        </p>
      ) : null}

      <div className="hist-card-grid">
        {cards.map((card) => (
          <article
            key={card.tecnico}
            className={`hist-card reveal hist-card-${foldVinculo(card.vinculo)}`}
          >
            <header className="hist-card-head">
              <h2>{card.tecnico}</h2>
              <span className="hist-vinculo">{card.vinculo}</span>
            </header>
            <p className="hist-card-meta">
              Período: {card.atividades} atividades (visitas) · {card.tarefas}{" "}
              tarefas
            </p>
            {card.meses.map((m) => (
              <div key={m.chave + m.titulo} className="hist-mes">
                <h3>{m.titulo}</h3>
                <div className="table-wrap">
                  <table className="data compact">
                    <thead>
                      <tr>
                        <th>Atividade</th>
                        <th>Qtde</th>
                        <th>Valor unit.</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.linhas.length === 0 ? (
                        <tr>
                          <td colSpan={4}>Sem linhas neste mês</td>
                        </tr>
                      ) : (
                        m.linhas.map((l, i) => (
                          <tr key={`${l.atividade}-${i}`}>
                            <td>{l.atividade}</td>
                            <td>{l.qtde || "—"}</td>
                            <td className={l.sem_preco ? "sem-preco" : ""}>
                              {l.sem_preco ? "sem preço" : l.valor_unit}
                            </td>
                            <td className={l.sem_preco ? "sem-preco" : ""}>
                              {l.sem_preco ? "sem preço" : l.total}
                            </td>
                          </tr>
                        ))
                      )}
                      <tr className="hist-subtotal">
                        <td>Subtotal</td>
                        <td>{m.subtotal_qtde || "—"}</td>
                        <td />
                        <td>{m.subtotal_valor}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <footer className="hist-card-total">
              <span>Total do período</span>
              <strong>
                {card.total_qtde || "—"} · {card.total_valor}
              </strong>
            </footer>
          </article>
        ))}
      </div>

      {!loading && cards.length === 0 && data?.status === "ok" ? (
        <p className="painel-foot">
          Sem cards para {labelPeriodo(mes)} nesta aba.
        </p>
      ) : null}
    </div>
  );
}
