import { num } from "./painel-parse";
import { MES_SHORT, pad2, ymFromBrDate } from "./periodo";

export const SEM_HISTORICO_PAI_LABEL =
  "SEM HISTÓRICO TCI (sem pai concluído desde 22/09)";

export type RetornoOfensorItem = {
  label: string;
  retornos: number;
};

export type RetornoLinha = {
  contrato: string;
  n_retorno: number;
  data_pai: string;
  tecnico_pai: string;
  pai_codigos: string;
  pai_fechamento: string;
  data_retorno: string;
  data_hora_atendimento: string;
  tecnico_atendeu: string;
  fechamento: string;
  motivo: string;
  observacao: string;
  grupo: "COM HISTÓRICO" | "SEM HISTÓRICO TCI" | string;
  /** Layout novo: GARANTIA | >30 DIAS | SEM DADOS (coluna Situação). */
  situacao?: string;
  /** Layout novo: mês do retorno (coluna «Mês do retorno») em YYYY-MM. */
  mes_retorno?: string | null;
};

export type RetornosResumo = {
  total_retornos: number;
  contratos: number;
  contratos_2plus: number;
  sem_historico: number;
  com_historico: number;
  set: number;
  out: number;
  nov: number;
  texto: string;
};

export type RetornosPayload = {
  atualizado_em: string;
  fonte: "sheets" | "fixture";
  status: "ok" | "aguardando_credencial_sheets" | "sem_dados";
  mensagem?: string;
  titulo: string;
  periodo_nota: string;
  /** null = sem fonte (nunca 0 inventado). */
  resumo: RetornosResumo | null;
  ofensor_fechamento: RetornoOfensorItem[];
  ofensor_pai: RetornoOfensorItem[];
  ofensor_atendeu: RetornoOfensorItem[];
  com_historico: RetornoLinha[];
  sem_historico: RetornoLinha[];
  meses_disponiveis: string[];
  mes_trabalho?: string | null;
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

function parseResumoLine(txt: string): RetornosResumo {
  const pick = (re: RegExp) => {
    const m = txt.match(re);
    return m ? Number(m[1]) : 0;
  };
  return {
    total_retornos: pick(/Total de retornos:\s*(\d+)/i),
    contratos: pick(/Contratos:\s*(\d+)/i),
    contratos_2plus: pick(/Contratos com 2\+ retornos:\s*(\d+)/i),
    sem_historico: pick(/SEM HIST[ÓO]RICO TCI:\s*(\d+)/i),
    com_historico: pick(/Com hist[óo]rico:\s*(\d+)/i),
    set: pick(/SET\s*(\d+)/i),
    out: pick(/OUT\s*(\d+)/i),
    nov: pick(/NOV\s*(\d+)/i),
    texto: txt,
  };
}

function isDashOrEmpty(raw: string): boolean {
  const s = raw.trim();
  return !s || /^[-–—]+$/.test(s);
}

/** Garante fechamento sempre com descrição explícita (nunca número solto nem "—"). */
export function formatFechamentoLabel(fechamento: string, motivo?: string): string {
  const raw = String(fechamento || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const mot = String(motivo || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (isDashOrEmpty(raw)) {
    return !isDashOrEmpty(mot)
      ? `Sem código — sem descrição na base (${mot})`
      : "Sem código — sem descrição na base";
  }

  const onlyCode = raw.match(/^(\d+)\s*[-–—:]?\s*$/);
  if (onlyCode) {
    return `${onlyCode[1]} — sem descrição na base`;
  }

  return raw;
}

export function formatTecnicoPaiLabel(line: Pick<RetornoLinha, "grupo" | "tecnico_pai">): string {
  if (line.grupo === "SEM HISTÓRICO TCI" || isDashOrEmpty(line.tecnico_pai)) {
    return SEM_HISTORICO_PAI_LABEL;
  }
  return line.tecnico_pai.trim();
}

export function formatTecnicoAtendeuLabel(
  line: Pick<RetornoLinha, "tecnico_atendeu">,
): string {
  if (isDashOrEmpty(line.tecnico_atendeu)) {
    return "Não informado na base";
  }
  return line.tecnico_atendeu.trim();
}

/** Mês de competência do retorno = data de atendimento (bate SET/OUT/NOV da planilha), fallback abertura. */
export function mesOfRetorno(
  line: Pick<RetornoLinha, "data_hora_atendimento" | "data_retorno" | "mes_retorno">,
): string | null {
  return (
    line.mes_retorno ||
    ymFromBrDate(line.data_hora_atendimento) ||
    ymFromBrDate(line.data_retorno)
  );
}

export function mesesFromRetornos(lines: RetornoLinha[]): string[] {
  const set = new Set<string>();
  for (const l of lines) {
    const ym = mesOfRetorno(l);
    if (ym) set.add(ym);
  }
  return [...set].sort();
}

function mapToSortedItems(counts: Map<string, number>): RetornoOfensorItem[] {
  return [...counts.entries()]
    .map(([label, retornos]) => ({ label, retornos }))
    .sort((a, b) => b.retornos - a.retornos || a.label.localeCompare(b.label, "pt-BR"));
}

/** Agrega o quadro OFENSOR (resumo) diretamente das linhas filtradas (sem "Outros" agrupado nem vazamentos). */
export function buildOfensorResumo(lines: RetornoLinha[]): {
  ofensor_fechamento: RetornoOfensorItem[];
  ofensor_pai: RetornoOfensorItem[];
  ofensor_atendeu: RetornoOfensorItem[];
} {
  const fechMap = new Map<string, number>();
  const paiMap = new Map<string, number>();
  const atendMap = new Map<string, number>();

  for (const l of lines) {
    const f = formatFechamentoLabel(l.fechamento, l.motivo);
    fechMap.set(f, (fechMap.get(f) || 0) + 1);

    const p = formatTecnicoPaiLabel(l);
    paiMap.set(p, (paiMap.get(p) || 0) + 1);

    const a = formatTecnicoAtendeuLabel(l);
    atendMap.set(a, (atendMap.get(a) || 0) + 1);
  }

  return {
    ofensor_fechamento: mapToSortedItems(fechMap),
    ofensor_pai: mapToSortedItems(paiMap),
    ofensor_atendeu: mapToSortedItems(atendMap),
  };
}

function parseLinha(row: unknown[]): RetornoLinha | null {
  const contrato = cell(row, 0);
  if (!contrato || !/^\d/.test(contrato)) return null;
  const grupoRaw = fold(cell(row, 21));
  let grupo: RetornoLinha["grupo"] = cell(row, 21) || "—";
  if (grupoRaw.includes("SEM HIST")) grupo = "SEM HISTÓRICO TCI";
  else if (grupoRaw.includes("COM HIST")) grupo = "COM HISTÓRICO";
  return {
    contrato,
    n_retorno: num(row[1]) || 1,
    data_pai: cell(row, 2),
    tecnico_pai: cell(row, 3),
    pai_codigos: cell(row, 4),
    pai_fechamento: cell(row, 5),
    data_retorno: cell(row, 6),
    data_hora_atendimento: cell(row, 7),
    tecnico_atendeu: cell(row, 8),
    fechamento: cell(row, 9),
    motivo: cell(row, 10),
    observacao: cell(row, 12) || cell(row, 11),
    grupo,
  };
}

/** «NOV/2026» → 2026-11 */
export function ymFromMesAbrev(raw: string): string | null {
  const m = fold(raw).match(/^([A-Z]{3})\.?\s*\/\s*(\d{4})$/);
  if (!m) return null;
  const idx = (MES_SHORT as readonly string[]).indexOf(m[1]);
  return idx > 0 ? `${m[2]}-${pad2(idx)}` : null;
}

const COLS_NOVO = {
  tecnico_pai: /^TECNICO DO PAI/,
  tecnico_atendeu: /^TECNICO QUE ATENDEU/,
  n_retorno: /^N\S*\s+DO RETORNO/,
  fechamento: /^FECHAMENTO DO RETORNO/,
  contrato: /^CONTRATO/,
  data_pai: /^DATA DO PAI/,
  tipo_pai: /^TIPO DO PAI/,
  data_hora: /^DATA\s*\/\s*HORA/,
  situacao: /^SITUACAO/,
  mes: /^MES DO RETORNO/,
  motivo: /^MOTIVO/,
  observacao: /^OBSERVACAO/,
  abertura: /^DATA DE ABERTURA/,
  pai_os: /^PAI\W+OS/,
  pai_fechamento: /^PAI\W+FECHAMENTO/,
} as const;

type ColsNovo = Record<keyof typeof COLS_NOVO, number>;

function findHeaderNovo(rows: unknown[][]): { idx: number; cols: ColsNovo } | null {
  for (let i = 0; i < rows.length; i++) {
    const heads = (rows[i] || []).map((c) => fold(String(c ?? "")));
    const cols = {} as ColsNovo;
    for (const [k, re] of Object.entries(COLS_NOVO)) {
      cols[k as keyof ColsNovo] = heads.findIndex((h) => re.test(h));
    }
    if (cols.tecnico_pai >= 0 && cols.contrato >= 0 && cols.mes >= 0) {
      return { idx: i, cols };
    }
  }
  return null;
}

function grupoFromSituacao(situacao: string): RetornoLinha["grupo"] {
  return fold(situacao).startsWith("SEM DADOS") ? "SEM HISTÓRICO TCI" : "COM HISTÓRICO";
}

function parseLinhaNovo(row: unknown[], c: ColsNovo): RetornoLinha | null {
  const at = (i: number) => (i >= 0 ? cell(row, i) : "");
  const contrato = at(c.contrato);
  if (!contrato || !/^\d/.test(contrato)) return null;
  const situacao = at(c.situacao);
  return {
    contrato,
    n_retorno: num(row[c.n_retorno]) || 1,
    data_pai: at(c.data_pai),
    tecnico_pai: at(c.tecnico_pai),
    pai_codigos: at(c.pai_os) || at(c.tipo_pai),
    pai_fechamento: at(c.pai_fechamento),
    data_retorno: at(c.abertura),
    data_hora_atendimento: at(c.data_hora),
    tecnico_atendeu: at(c.tecnico_atendeu),
    fechamento: at(c.fechamento),
    motivo: at(c.motivo),
    observacao: at(c.observacao),
    grupo: grupoFromSituacao(situacao),
    situacao,
    mes_retorno: ymFromMesAbrev(at(c.mes)),
  };
}

function resumoFromLinhas(lines: RetornoLinha[], texto: string): RetornosResumo {
  const porContrato = new Map<string, number>();
  const porMes = new Map<string, number>();
  let sem = 0;
  for (const l of lines) {
    porContrato.set(l.contrato, (porContrato.get(l.contrato) || 0) + 1);
    const ym = mesOfRetorno(l);
    if (ym) {
      const mo = ym.slice(5);
      porMes.set(mo, (porMes.get(mo) || 0) + 1);
    }
    if (l.grupo === "SEM HISTÓRICO TCI") sem++;
  }
  return {
    total_retornos: lines.length,
    contratos: porContrato.size,
    contratos_2plus: [...porContrato.values()].filter((n) => n >= 2).length,
    sem_historico: sem,
    com_historico: lines.length - sem,
    set: porMes.get("09") || 0,
    out: porMes.get("10") || 0,
    nov: porMes.get("11") || 0,
    texto,
  };
}

/** A2 do layout novo é o seletor «MÊS ▸»; nunca vira nota de período. */
function notaValida(raw: string): string {
  const f = fold(raw);
  return f.startsWith("MES") && raw.includes("▸") ? "" : raw;
}

/**
 * Espelho da aba RETORNOS. Cabeçalho do detalhe é achado por nome (layout novo:
 * Técnico do PAI / Contrato / Mês do retorno; antigo: CONTRATO em A). `layout: null`
 * = cabeçalho não encontrado → tratar como sem dados.
 */
export function parseRetornosSheet(rows: unknown[][]): Omit<
  RetornosPayload,
  "atualizado_em" | "fonte" | "status" | "mensagem" | "meses_disponiveis"
> & { layout: "novo" | "antigo" | null } {
  const titulo = cell(rows[0], 0) || "RETORNOS";

  const com_historico: RetornoLinha[] = [];
  const sem_historico: RetornoLinha[] = [];
  const push = (line: RetornoLinha | null) => {
    if (!line) return;
    if (line.grupo === "SEM HISTÓRICO TCI") sem_historico.push(line);
    else com_historico.push(line);
  };

  let layout: "novo" | "antigo" | null = null;
  let periodo_nota = "";
  let resumo: RetornosResumo | null = null;

  const novo = findHeaderNovo(rows);
  if (novo) {
    layout = "novo";
    for (let i = novo.idx + 1; i < rows.length; i++) {
      push(parseLinhaNovo(rows[i] || [], novo.cols));
    }
    periodo_nota = notaValida(cell(rows[3], 0));
    resumo = resumoFromLinhas([...com_historico, ...sem_historico], cell(rows[2], 0));
  } else {
    let headerIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if (fold(cell(rows[i], 0)) === "CONTRATO" && fold(cell(rows[i], 1)).includes("RETORNO")) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx >= 0) {
      layout = "antigo";
      for (let i = headerIdx + 1; i < rows.length; i++) {
        const marker = fold(cell(rows[i], 0));
        if (marker.startsWith("COM HISTORICO") || marker.startsWith("SEM HISTORICO")) {
          continue;
        }
        push(parseLinha(rows[i] || []));
      }
      periodo_nota = notaValida(cell(rows[1], 0));
      resumo = parseResumoLine(cell(rows[2], 0));
    }
  }

  const { ofensor_fechamento, ofensor_pai, ofensor_atendeu } = buildOfensorResumo([
    ...com_historico,
    ...sem_historico,
  ]);

  return {
    titulo,
    periodo_nota,
    resumo,
    ofensor_fechamento,
    ofensor_pai,
    ofensor_atendeu,
    com_historico,
    sem_historico,
    layout,
  };
}

export function emptyRetornosPayload(mensagem?: string): RetornosPayload {
  return {
    atualizado_em: new Date().toISOString(),
    fonte: "fixture",
    status: "aguardando_credencial_sheets",
    mensagem,
    titulo: "RETORNOS",
    periodo_nota: "",
    resumo: null,
    ofensor_fechamento: [],
    ofensor_pai: [],
    ofensor_atendeu: [],
    com_historico: [],
    sem_historico: [],
    meses_disponiveis: [],
  };
}
