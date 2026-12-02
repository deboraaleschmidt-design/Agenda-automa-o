import { num } from "./painel-parse";
import { normalizeMesParam } from "./periodo";

export type PgmTema = "iat" | "neutra";

export type PgmGridRow = {
  tecnico: string;
  valores: string[];
  valoresNum: number[];
  isTotal: boolean;
};

export type PgmGridBlock = {
  titulo: string;
  diasSemana: string[];
  diasHeader: string[];
  rows: PgmGridRow[];
};

export type PgmAmAxRow = {
  mes_aaaamm: string;
  mes_ym: string;
  tecnico: string;
  vinculo: string;
  base_area: string;
  data: string;
  quinzena: "1" | "2" | string;
  qtd: number;
  unitario: number;
  unitario_label: string;
  valor: number;
  valor_label: string;
  acum_quinzena: number;
  acum_quinzena_label: string;
  fonte: string;
  atualizado_em: string;
};

export type PgmTecnicoResumo = {
  tecnico: string;
  vinculo: string;
  base_area: string;
  q1_qtd: number;
  q1_valor: number;
  q2_qtd: number;
  q2_valor: number;
  total_qtd: number;
  total_valor: number;
  unitario: number;
};

export type PgmConferencia = {
  status: "ok" | "conferir" | "sem_fechado" | "trabalho";
  mensagem: string;
  divergencias: string[];
  linhas_teste: number;
  linhas_fechado: number;
  qtd_teste: number;
  qtd_fechado: number;
  valor_teste: number;
  valor_fechado: number;
};

export type PgmPayload = {
  atualizado_em: string;
  fonte: "sheets" | "fixture";
  status: "ok" | "aguardando_credencial_sheets";
  mensagem?: string;
  tema: PgmTema;
  mes: string;
  mes_trabalho: string | null;
  meses_disponiveis: string[];
  fonte_planilha: "trabalho" | "fechado" | "am_ax";
  fechado_link: string | null;
  fechado_nome: string | null;
  titulo: string;
  regra: string;
  datas_pagamento: string;
  valor_unitario: number | null;
  valor_unitario_label: string;
  tipos_nota: string;
  /** Blocos da aba viva (mês de trabalho). */
  blocos_ao_vivo: PgmGridBlock[];
  /** Resumo e linhas históricas AM:AX (ou mês selecionado). */
  resumo_tecnicos: PgmTecnicoResumo[];
  linhas_am_ax: PgmAmAxRow[];
  totais: {
    q1_qtd: number;
    q1_valor: number;
    q2_qtd: number;
    q2_valor: number;
    total_qtd: number;
    total_valor: number;
  };
  conferencia: PgmConferencia;
};

function fold(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cell(row: unknown[] | undefined, idx: number): string {
  if (idx < 0) return "";
  return String(row?.[idx] ?? "")
    .replace(/\u00a0/g, " ")
    .trim();
}

export function parseMoneyBr(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = String(v ?? "")
    .replace(/R\$/gi, "")
    .replace(/\u00a0/g, "")
    .replace(/\./g, "")
    .replace(",", ".")
    .trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function moneyRound(n: number): number {
  return Math.round(n * 100) / 100;
}

export function parsePgmDatasA3(a3: string): {
  q1PagoEm: string | null;
  q2PagoEm: string | null;
} {
  const m1 = a3.match(/1[ªa]\s*quinzena[^:]*:\s*([^·]+)/i);
  const m2 = a3.match(/2[ªa]\s*quinzena[^:]*:\s*([^·]+)/i);
  return {
    q1PagoEm: m1 ? m1[1].trim() : null,
    q2PagoEm: m2 ? m2[1].trim() : null,
  };
}

function isWeekdayRow(row: unknown[]): boolean {
  const tokens = row.slice(1, 10).map(fold).filter(Boolean);
  const days = new Set(["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SAB"]);
  return tokens.length >= 3 && tokens.filter((t) => days.has(t)).length >= 3;
}

function parseBlockAt(rows: unknown[][], startIdx: number): {
  block: PgmGridBlock;
  nextIdx: number;
} {
  const titulo = cell(rows[startIdx], 0);
  let diasSemana: string[] = [];
  let diasHeader: string[] = [];
  let dataStart = startIdx + 1;

  for (let i = startIdx + 1; i < Math.min(startIdx + 6, rows.length); i++) {
    const row = rows[i] || [];
    if (isWeekdayRow(row)) {
      diasSemana = row.slice(1).map((c) => cell([c], 0)).filter((_, idx) => idx < 31);
      continue;
    }
    const c0 = fold(row[0]);
    if (c0.startsWith("TECNICO") || c0 === "TECNICO") {
      // Colunas de dia até o último cabeçalho preenchido (28–31 ou TOTAL).
      const cols: string[] = [];
      for (let c = 1; c < row.length; c++) {
        const h = cell(row, c);
        if (!h) {
          if (cols.length >= 28) break;
          continue;
        }
        cols.push(h);
      }
      diasHeader = cols;
      dataStart = i + 1;
      break;
    }
  }

  const colCount = diasHeader.length;
  if (diasSemana.length > colCount && colCount > 0) {
    diasSemana = diasSemana.slice(0, colCount);
  }

  const parsedRows: PgmGridRow[] = [];
  let i = dataStart;
  for (; i < rows.length; i++) {
    const row = rows[i] || [];
    const nome = cell(row, 0);
    if (!nome) break;
    const u = fold(nome);
    if (
      u.startsWith("VALOR DO DIA") ||
      u.startsWith("ACUMULADO DA QUINZENA") ||
      u.startsWith("QUANTIDADE DE INSTAL")
    ) {
      break;
    }
    if (u.startsWith("(NENHUM TECNICO")) {
      parsedRows.push({
        tecnico: nome,
        valores: [],
        valoresNum: [],
        isTotal: false,
      });
      continue;
    }
    const valores: string[] = [];
    const valoresNum: number[] = [];
    for (let c = 1; c <= colCount; c++) {
      const raw = cell(row, c);
      valores.push(raw);
      valoresNum.push(raw.includes("R$") ? parseMoneyBr(raw) : num(raw));
    }
    const isTotal = u.startsWith("TOTAL");
    parsedRows.push({ tecnico: nome, valores, valoresNum, isTotal });
    if (isTotal) {
      i += 1;
      break;
    }
  }

  return {
    block: { titulo, diasSemana, diasHeader, rows: parsedRows },
    nextIdx: i,
  };
}

export function parsePgmLiveSheet(rows: unknown[][]): {
  titulo: string;
  regra: string;
  datas_pagamento: string;
  valor_unitario: number | null;
  valor_unitario_label: string;
  tipos_nota: string;
  blocos: PgmGridBlock[];
} {
  let titulo = cell(rows[0], 0);
  let regra = cell(rows[1], 0);
  let datas_pagamento = cell(rows[2], 0);
  let valor_unitario: number | null = null;
  let valor_unitario_label = "—";
  let tipos_nota = "";

  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const c0 = fold(rows[i]?.[0]);
    if (!titulo && c0.includes("PGM ")) titulo = cell(rows[i], 0);
    if (c0.includes("PAGAMENTO PJ") && c0.includes("QUINZENA")) {
      datas_pagamento = cell(rows[i], 0);
    }
    if (c0.includes("VALOR POR INSTAL")) {
      valor_unitario_label = cell(rows[i], 1) || "—";
      const parsed = parseMoneyBr(rows[i]?.[1]);
      valor_unitario = parsed > 0 ? parsed : null;
    }
    if (c0.startsWith("TIPOS (")) {
      tipos_nota = cell(rows[i], 0);
    }
  }

  const blocos: PgmGridBlock[] = [];
  for (let i = 0; i < rows.length; i++) {
    const u = fold(rows[i]?.[0]);
    if (
      u.startsWith("QUANTIDADE DE INSTAL") ||
      u.startsWith("VALOR DO DIA") ||
      u.startsWith("ACUMULADO DA QUINZENA")
    ) {
      const { block, nextIdx } = parseBlockAt(rows, i);
      if (block.diasHeader.length > 0 || block.rows.length > 0) {
        blocos.push(block);
      }
      i = Math.max(i, nextIdx - 1);
    }
  }

  return {
    titulo,
    regra,
    datas_pagamento,
    valor_unitario,
    valor_unitario_label,
    tipos_nota,
    blocos,
  };
}

export function parsePgmAmAxRows(rows: unknown[][]): PgmAmAxRow[] {
  if (!rows.length) return [];
  let headerIdx = -1;
  let colMes = 0;
  let colTec = 1;
  let colVinc = 2;
  let colBase = 3;
  let colData = 4;
  let colQuinz = 5;
  let colQtd = 6;
  let colUnit = 7;
  let colVal = 8;
  let colAcum = 9;
  let colFonte = 10;
  let colAtu = 11;

  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const hdr = (rows[i] || []).map(fold);
    const mIdx = hdr.findIndex((h) => h.startsWith("MES"));
    const tIdx = hdr.findIndex((h) => h.includes("TECNICO"));
    if (mIdx >= 0 && tIdx >= 0) {
      headerIdx = i;
      colMes = mIdx;
      colTec = tIdx;
      colVinc = hdr.findIndex((h) => h.includes("VINCULO"));
      colBase = hdr.findIndex((h) => h.includes("BASE"));
      colData = hdr.findIndex((h) => h === "DATA");
      colQuinz = hdr.findIndex((h) => h.includes("QUINZENA") && !h.includes("ACUM"));
      colQtd = hdr.findIndex((h) => h === "QTD");
      colUnit = hdr.findIndex((h) => h.includes("UNIT"));
      colVal = hdr.findIndex((h) => h.startsWith("VALOR"));
      colAcum = hdr.findIndex((h) => h.includes("ACUM"));
      colFonte = hdr.findIndex((h) => h.includes("FONTE"));
      colAtu = hdr.findIndex((h) => h.includes("ATUALIZADO"));
      break;
    }
  }

  if (headerIdx < 0) return [];
  const out: PgmAmAxRow[] = [];

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const mesRaw = cell(row, colMes);
    const tecnico = cell(row, colTec);
    if (!mesRaw && !tecnico) continue;
    const mes_ym = normalizeMesParam(mesRaw);
    if (!/^\d{4}-\d{2}$/.test(mes_ym)) continue;
    const qRaw = cell(row, colQuinz);
    const quinzena = qRaw.includes("2") ? "2" : qRaw.includes("1") ? "1" : qRaw;
    out.push({
      mes_aaaamm: mesRaw,
      mes_ym,
      tecnico,
      vinculo: cell(row, colVinc) || "PJ",
      base_area: cell(row, colBase) || "—",
      data: cell(row, colData),
      quinzena,
      qtd: num(row[colQtd]),
      unitario: parseMoneyBr(row[colUnit]),
      unitario_label: cell(row, colUnit) || "—",
      valor: parseMoneyBr(row[colVal]),
      valor_label: cell(row, colVal) || "—",
      acum_quinzena: parseMoneyBr(row[colAcum]),
      acum_quinzena_label: cell(row, colAcum) || "—",
      fonte: cell(row, colFonte),
      atualizado_em: cell(row, colAtu),
    });
  }
  return out;
}

export function summarizeAmAx(rows: PgmAmAxRow[]): {
  resumo_tecnicos: PgmTecnicoResumo[];
  totais: PgmPayload["totais"];
} {
  const byTech = new Map<string, PgmTecnicoResumo>();
  let q1_qtd = 0;
  let q1_valor = 0;
  let q2_qtd = 0;
  let q2_valor = 0;

  for (const r of rows) {
    const k = fold(r.tecnico);
    let cur = byTech.get(k);
    if (!cur) {
      cur = {
        tecnico: r.tecnico,
        vinculo: r.vinculo,
        base_area: r.base_area,
        q1_qtd: 0,
        q1_valor: 0,
        q2_qtd: 0,
        q2_valor: 0,
        total_qtd: 0,
        total_valor: 0,
        unitario: r.unitario,
      };
      byTech.set(k, cur);
    }
    if (r.quinzena === "1") {
      cur.q1_qtd += r.qtd;
      cur.q1_valor = moneyRound(cur.q1_valor + r.valor);
      q1_qtd += r.qtd;
      q1_valor = moneyRound(q1_valor + r.valor);
    } else {
      cur.q2_qtd += r.qtd;
      cur.q2_valor = moneyRound(cur.q2_valor + r.valor);
      q2_qtd += r.qtd;
      q2_valor = moneyRound(q2_valor + r.valor);
    }
    cur.total_qtd += r.qtd;
    cur.total_valor = moneyRound(cur.total_valor + r.valor);
    if (!cur.unitario && r.unitario) cur.unitario = r.unitario;
  }

  const resumo_tecnicos = [...byTech.values()].sort(
    (a, b) =>
      b.total_valor - a.total_valor ||
      b.total_qtd - a.total_qtd ||
      a.tecnico.localeCompare(b.tecnico, "pt-BR"),
  );

  return {
    resumo_tecnicos,
    totais: {
      q1_qtd,
      q1_valor,
      q2_qtd,
      q2_valor,
      total_qtd: q1_qtd + q2_qtd,
      total_valor: moneyRound(q1_valor + q2_valor),
    },
  };
}

function rowSig(r: PgmAmAxRow): string {
  return `${fold(r.tecnico)}|${r.data}|${r.quinzena}|${r.qtd}|${moneyRound(r.unitario)}|${moneyRound(r.valor)}`;
}

/**
 * Confere AM:AX da TESTE ao vivo contra AM:AX do FECHADO para o mês.
 * Divergência = aviso "conferir", nunca corrigir números automaticamente.
 */
export function compareAmAx(
  testeRows: PgmAmAxRow[],
  fechadoRows: PgmAmAxRow[],
  mesYm: string,
): PgmConferencia {
  const t = testeRows.filter((r) => r.mes_ym === mesYm);
  const f = fechadoRows.filter((r) => r.mes_ym === mesYm);
  const qtd_teste = t.reduce((s, r) => s + r.qtd, 0);
  const qtd_fechado = f.reduce((s, r) => s + r.qtd, 0);
  const valor_teste = moneyRound(t.reduce((s, r) => s + r.valor, 0));
  const valor_fechado = moneyRound(f.reduce((s, r) => s + r.valor, 0));

  const divergencias: string[] = [];
  if (t.length !== f.length) {
    divergencias.push(
      `Qtd de linhas: TESTE ${t.length} × FECHADO ${f.length}`,
    );
  }
  if (qtd_teste !== qtd_fechado) {
    divergencias.push(`Soma QTD: TESTE ${qtd_teste} × FECHADO ${qtd_fechado}`);
  }
  if (Math.abs(valor_teste - valor_fechado) > 0.01) {
    divergencias.push(
      `Total R$: TESTE ${valor_teste.toFixed(2)} × FECHADO ${valor_fechado.toFixed(2)}`,
    );
  }

  if (divergencias.length === 0) {
    const sigT = t.map(rowSig).sort();
    const sigF = f.map(rowSig).sort();
    for (let i = 0; i < sigT.length; i++) {
      if (sigT[i] !== sigF[i]) {
        divergencias.push(
          `Diferença no registro ${sigT[i]} vs ${sigF[i]}`,
        );
        if (divergencias.length >= 3) break;
      }
    }
  }

  if (divergencias.length > 0) {
    return {
      status: "conferir",
      mensagem: `conferir: divergência entre AM:AX ao vivo (TESTE) e AM:AX do FECHADO (${mesYm}) — valores mantidos da TESTE sem correção automática.`,
      divergencias,
      linhas_teste: t.length,
      linhas_fechado: f.length,
      qtd_teste,
      qtd_fechado,
      valor_teste,
      valor_fechado,
    };
  }

  return {
    status: "ok",
    mensagem: `Conferido (${mesYm}): AM:AX da TESTE bate 100% com AM:AX do FECHADO (${t.length} linhas · ${qtd_teste} un. · R$ ${valor_teste.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}).`,
    divergencias: [],
    linhas_teste: t.length,
    linhas_fechado: f.length,
    qtd_teste,
    qtd_fechado,
    valor_teste,
    valor_fechado,
  };
}

export function emptyPgmPayload(
  tema: PgmTema,
  mes: string,
  mensagem: string,
): PgmPayload {
  return {
    atualizado_em: new Date().toISOString(),
    fonte: "fixture",
    status: "aguardando_credencial_sheets",
    mensagem,
    tema,
    mes,
    mes_trabalho: null,
    meses_disponiveis: [],
    fonte_planilha: "trabalho",
    fechado_link: null,
    fechado_nome: null,
    titulo: tema === "iat" ? "PGM IAT — PAGAMENTO PJ" : "PGM NEUTRA — PAGAMENTO PJ",
    regra: "",
    datas_pagamento: "",
    valor_unitario: null,
    valor_unitario_label: "—",
    tipos_nota: "",
    blocos_ao_vivo: [],
    resumo_tecnicos: [],
    linhas_am_ax: [],
    totais: {
      q1_qtd: 0,
      q1_valor: 0,
      q2_qtd: 0,
      q2_valor: 0,
      total_qtd: 0,
      total_valor: 0,
    },
    conferencia: {
      status: "sem_fechado",
      mensagem,
      divergencias: [],
      linhas_teste: 0,
      linhas_fechado: 0,
      qtd_teste: 0,
      qtd_fechado: 0,
      valor_teste: 0,
      valor_fechado: 0,
    },
  };
}
