import { num } from "./painel-parse";
import { ymFromBrDate } from "./periodo";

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
};

export type RetornosPayload = {
  atualizado_em: string;
  fonte: "sheets" | "fixture";
  status: "ok" | "aguardando_credencial_sheets";
  mensagem?: string;
  titulo: string;
  periodo_nota: string;
  resumo: {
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
  ofensor_fechamento: RetornoOfensorItem[];
  ofensor_pai: RetornoOfensorItem[];
  ofensor_atendeu: RetornoOfensorItem[];
  com_historico: RetornoLinha[];
  sem_historico: RetornoLinha[];
  meses_disponiveis: string[];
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

function parseResumoLine(txt: string): RetornosPayload["resumo"] {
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
  line: Pick<RetornoLinha, "data_hora_atendimento" | "data_retorno">,
): string | null {
  return ymFromBrDate(line.data_hora_atendimento) || ymFromBrDate(line.data_retorno);
}

export function mesesFromRetornos(lines: RetornoLinha[]): string[] {
  const set = new Set<string>();
  for (const l of lines) {
    const ym = mesOfRetorno(l);
    if (ym) set.add(ym);
  }
  return set.size > 0 ? [...set].sort() : ["2026-09", "2026-10", "2026-11"];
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

/** Espelho da aba RETORNOS (substitui RETORNO CREDENCIADA). */
export function parseRetornosSheet(rows: unknown[][]): Omit<
  RetornosPayload,
  "atualizado_em" | "fonte" | "status" | "mensagem" | "meses_disponiveis"
> {
  const titulo = cell(rows[0], 0) || "RETORNOS";
  const periodo_nota = cell(rows[1], 0) || "";
  const resumo = parseResumoLine(cell(rows[2], 0) || "");

  let headerIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    if (fold(cell(rows[i], 0)) === "CONTRATO" && fold(cell(rows[i], 1)).includes("RETORNO")) {
      headerIdx = i;
      break;
    }
  }

  const com_historico: RetornoLinha[] = [];
  const sem_historico: RetornoLinha[] = [];
  if (headerIdx >= 0) {
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const marker = fold(cell(rows[i], 0));
      if (marker.startsWith("COM HISTORICO") || marker.startsWith("SEM HISTORICO")) {
        continue;
      }
      const line = parseLinha(rows[i] || []);
      if (!line) continue;
      if (line.grupo === "SEM HISTÓRICO TCI") sem_historico.push(line);
      else com_historico.push(line);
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
    resumo: {
      total_retornos: 0,
      contratos: 0,
      contratos_2plus: 0,
      sem_historico: 0,
      com_historico: 0,
      set: 0,
      out: 0,
      nov: 0,
      texto: "",
    },
    ofensor_fechamento: [],
    ofensor_pai: [],
    ofensor_atendeu: [],
    com_historico: [],
    sem_historico: [],
    meses_disponiveis: ["2026-09", "2026-10", "2026-11"],
  };
}
