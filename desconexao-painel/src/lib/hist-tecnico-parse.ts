import { num } from "./painel-parse";
import { normalizeMesParam } from "./periodo";

const MONTH_DEFS: Array<{ full: string; abbr: string; mm: string }> = [
  { full: "JANEIRO", abbr: "JAN", mm: "01" },
  { full: "FEVEREIRO", abbr: "FEV", mm: "02" },
  { full: "MARCO", abbr: "MAR", mm: "03" },
  { full: "ABRIL", abbr: "ABR", mm: "04" },
  { full: "MAIO", abbr: "MAI", mm: "05" },
  { full: "JUNHO", abbr: "JUN", mm: "06" },
  { full: "JULHO", abbr: "JUL", mm: "07" },
  { full: "AGOSTO", abbr: "AGO", mm: "08" },
  { full: "SETEMBRO", abbr: "SET", mm: "09" },
  { full: "OUTUBRO", abbr: "OUT", mm: "10" },
  { full: "NOVEMBRO", abbr: "NOV", mm: "11" },
  { full: "DEZEMBRO", abbr: "DEZ", mm: "12" },
];

const MM_TO_ABBR: Record<string, string> = Object.fromEntries(
  MONTH_DEFS.map((m) => [m.mm, m.abbr]),
);
const ABBR_TO_MM: Record<string, string> = Object.fromEntries(
  MONTH_DEFS.map((m) => [m.abbr, m.mm]),
);

export type HistLinha = {
  atividade: string;
  qtde: number;
  valor_unit: string;
  total: string;
  sem_preco: boolean;
};

export type HistMesBlock = {
  chave: string;
  titulo: string;
  visitas: number;
  linhas: HistLinha[];
  subtotal_qtde: number;
  subtotal_valor: string;
};

export type HistCard = {
  tecnico: string;
  vinculo: "PJ" | "CLT" | string;
  atividades: number;
  tarefas: number;
  meses: HistMesBlock[];
  total_qtde: number;
  total_valor: string;
};

export type HistTecnicoPayload = {
  atualizado_em: string;
  fonte: "sheets" | "fixture";
  status: "ok" | "aguardando_credencial_sheets";
  mensagem?: string;
  titulo: string;
  periodo_nota: string;
  ordem_nota: string;
  cards: HistCard[];
  meses_disponiveis: string[];
  mes_trabalho?: string | null;
  fonte_planilha?: "trabalho" | "fechado";
  fechado_link?: string | null;
  fechado_nome?: string | null;
};

function cell(row: unknown[] | undefined, i: number): string {
  return String(row?.[i] ?? "")
    .replace(/\u00a0/g, " ")
    .trim();
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isSemPreco(v: string): boolean {
  return fold(v).includes("SEM PRECO");
}

function parseVisitas(titulo: string): number {
  const m = titulo.match(/(\d+)\s*visitas?/i);
  return m ? Number(m[1]) : 0;
}

function matchMonthDef(titulo: string): { full: string; abbr: string; mm: string } | null {
  const u = fold(titulo);
  for (const def of MONTH_DEFS) {
    if (
      u.startsWith(def.full) ||
      new RegExp(`^${def.abbr}(\\b|\\s|\\(|·|-|/)`).test(u)
    ) {
      return def;
    }
  }
  return null;
}

function mesChave(titulo: string): string {
  const def = matchMonthDef(titulo);
  if (def) return def.abbr;
  return titulo.slice(0, 12) || "—";
}

function parsePeriodo(txt: string): { atividades: number; tarefas: number } {
  const a = txt.match(/(\d+)\s*atividades?/i);
  const t = txt.match(/(\d+)\s*tarefas?/i);
  return { atividades: a ? Number(a[1]) : 0, tarefas: t ? Number(t[1]) : 0 };
}

function isNameRow(row: unknown[], offset: number): boolean {
  const nome = cell(row, offset);
  const vinculo = fold(cell(row, offset + 3));
  if (!nome || nome.length < 3) return false;
  const f = fold(nome);
  if (f.startsWith("PERIODO") || f.startsWith("SUBTOTAL")) return false;
  if (f.startsWith("TOTAL") || f.startsWith("ORDEM")) return false;
  if (matchMonthDef(nome)) return false;
  return vinculo === "PJ" || vinculo === "CLT";
}

function parseCardAt(
  rows: unknown[][],
  start: number,
  offset: number,
): HistCard | null {
  const head = rows[start] || [];
  if (!isNameRow(head, offset)) return null;
  const tecnico = cell(head, offset);
  const vinculo = fold(cell(head, offset + 3)) || "—";
  let atividades = 0;
  let tarefas = 0;
  const meses: HistMesBlock[] = [];
  let total_qtde = 0;
  let total_valor = "—";

  let cur: HistMesBlock | null = null;

  for (let i = start + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    if (isNameRow(row, 0) || isNameRow(row, 5) || isNameRow(row, 10)) {
      if (i > start + 1) break;
    }
    const a0 = cell(row, offset);
    const a0u = fold(a0);
    if (!a0 && !cell(row, offset + 1) && !cell(row, offset + 2)) {
      continue;
    }
    if (a0u.startsWith("PERIODO")) {
      const p = parsePeriodo(a0);
      atividades = p.atividades;
      tarefas = p.tarefas;
      continue;
    }
    const monthDef = matchMonthDef(a0);
    if (monthDef) {
      if (cur) meses.push(cur);
      cur = {
        chave: monthDef.abbr,
        titulo: a0,
        visitas: parseVisitas(a0),
        linhas: [],
        subtotal_qtde: 0,
        subtotal_valor: "—",
      };
      continue;
    }
    if (a0u.startsWith("SUBTOTAL")) {
      if (cur) {
        cur.subtotal_qtde = num(row[offset + 1]);
        cur.subtotal_valor = cell(row, offset + 3) || "—";
        meses.push(cur);
        cur = null;
      }
      continue;
    }
    if (a0u.startsWith("TOTAL DO PERIODO") || a0u.startsWith("TOTAL DO PERÍODO")) {
      total_qtde = num(row[offset + 1]);
      total_valor = cell(row, offset + 3) || "—";
      if (cur) {
        meses.push(cur);
        cur = null;
      }
      break;
    }
    if (cur && a0) {
      const valor_unit = cell(row, offset + 2) || "—";
      const total = cell(row, offset + 3) || "—";
      cur.linhas.push({
        atividade: a0,
        qtde: num(row[offset + 1]),
        valor_unit,
        total,
        sem_preco: isSemPreco(valor_unit) || isSemPreco(total),
      });
    }
  }
  if (cur) meses.push(cur);

  return {
    tecnico,
    vinculo,
    atividades,
    tarefas,
    meses,
    total_qtde,
    total_valor,
  };
}

function isPjVinculo(v: string): boolean {
  return fold(v) === "PJ";
}

/** Debora 18/11 18:23: PJ por atividades desc, depois CLT desc. */
export function sortHistoricoCards(cards: HistCard[]): HistCard[] {
  return [...cards].sort((a, b) => {
    const aPj = isPjVinculo(a.vinculo) ? 0 : 1;
    const bPj = isPjVinculo(b.vinculo) ? 0 : 1;
    if (aPj !== bPj) return aPj - bPj;
    return (
      b.atividades - a.atividades ||
      fold(a.tecnico).localeCompare(fold(b.tecnico))
    );
  });
}

/** Layout atual: 3 cards/fileira com 4 cols + 1 spacer (A–D · F–I · K–N). */
const CARD_OFFSETS = [0, 5, 10] as const;

/**
 * Espelho da aba HISTÓRICO TÉCNICO (cards 3 por fileira).
 * Ordem de exibição: PJ atividades desc → CLT atividades desc.
 */
export function parseHistoricoTecnico(rows: unknown[][]): {
  titulo: string;
  periodo_nota: string;
  ordem_nota: string;
  cards: HistCard[];
} {
  const titulo = cell(rows[0], 0) || "HISTÓRICO TÉCNICO";
  const periodo_nota = cell(rows[1], 0) || cell(rows[3], 0) || "";
  const ordem_nota =
    "ORDEM ▸ PJ (maior → menor nº de atividades)  ·  depois CLT (maior → menor)";
  const cards: HistCard[] = [];
  const seen = new Set<string>();

  for (let i = 5; i < rows.length; i++) {
    const row = rows[i] || [];
    for (const offset of CARD_OFFSETS) {
      if (!isNameRow(row, offset)) continue;
      const card = parseCardAt(rows, i, offset);
      if (!card) continue;
      const key = fold(card.tecnico);
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(card);
    }
  }

  return {
    titulo,
    periodo_nota,
    ordem_nota,
    cards: sortHistoricoCards(cards),
  };
}

export function extractMesesFromHistCards(
  cards: HistCard[],
  hintText = "",
): string[] {
  const yearMatch = hintText.match(/\b(20\d{2})\b/);
  const defaultYear = yearMatch
    ? yearMatch[1]
    : String(new Date().getFullYear());
  const out = new Set<string>();
  for (const c of cards) {
    for (const m of c.meses) {
      const mm = ABBR_TO_MM[m.chave];
      if (!mm) continue;
      const yInTitle = m.titulo.match(/\b(20\d{2})\b/);
      const y = yInTitle ? yInTitle[1] : defaultYear;
      out.add(`${y}-${mm}`);
    }
  }
  return [...out].sort();
}

export function emptyHistTecnicoPayload(mensagem?: string): HistTecnicoPayload {
  return {
    atualizado_em: new Date().toISOString(),
    fonte: "fixture",
    status: "aguardando_credencial_sheets",
    mensagem,
    titulo: "HISTÓRICO TÉCNICO",
    periodo_nota: "",
    ordem_nota: "",
    cards: [],
    meses_disponiveis: [],
  };
}

/** Filtra linhas de mês no card (TOTAL | YYYY | YYYY-MM | YYYYMM). */
export function filterCardMes(card: HistCard, mes: string): HistCard {
  const raw = normalizeMesParam(mes);
  if (
    !raw ||
    raw.toUpperCase() === "TOTAL" ||
    raw.toUpperCase() === "ATUAL" ||
    /^\d{4}$/.test(raw)
  ) {
    return card;
  }
  const mm = /^\d{4}-\d{2}$/.test(raw)
    ? raw.slice(5, 7)
    : /^\d{2}$/.test(raw)
      ? raw
      : "";
  const want = (mm && MM_TO_ABBR[mm]) || mesChave(raw);
  const meses = card.meses.filter((m) => m.chave === want);
  const subQ = meses.reduce((s, m) => s + m.subtotal_qtde, 0);
  const subV =
    meses.length === 1
      ? meses[0].subtotal_valor
      : meses.map((m) => m.subtotal_valor).join(" · ") || "—";
  return {
    ...card,
    meses,
    total_qtde: subQ,
    total_valor: subV,
  };
}
