/** Faróis e séries do Resumo IAT — só a partir de ranking/retornos reais. */

import type { IatBlock } from "./iat-parse";
import {
  daysInMonth,
  isAnoOnly,
  isMesYm,
  isTotal,
  MES_SHORT,
  normalizeMesParam,
  pad2,
  parsePeriodo,
} from "./periodo";

export type FarolNivel = "verde" | "amarelo" | "vermelho" | "sem_dados";

export type TechProducao = {
  tecnico: string;
  base: string;
  produtivas: number;
  improdutivas: number;
  /** Dias com atividade (prod ou improd > 0); opcional p/ tendência parcial. */
  diasTrabalhados?: number | null;
};

export type FarolProducaoRow = {
  tecnico: string;
  base: string;
  produtivas: number;
  mediaEquipe: number | null;
  nivel: FarolNivel;
  destaqueMax: boolean;
  rotulo?: string;
};

export type FarolTaxaRow = {
  tecnico: string;
  base: string;
  numerador: number;
  denominador: number;
  /** null = sem dados (nunca inventar 0%). */
  taxa: number | null;
  mediaEquipe: number | null;
  nivel: FarolNivel;
  destaqueMax: boolean;
  /** true quando o numerador veio da fonte; false/undefined se taxa null. */
  taxaConfirmada?: boolean;
};

export type TendenciaDir =
  | "alta"
  | "baixa"
  | "estavel"
  | "parcial"
  | "sem_dados";

export type TendenciaTech = {
  tecnico: string;
  atual: number | null;
  anterior: number | null;
  /** Variação usada na ordenação (atual − anterior na métrica do modo). */
  variacao: number | null;
  direcao: TendenciaDir;
  parcial: boolean;
};

export type PontoMensal = {
  ym: string;
  label: string;
  produtivas: number | null;
};

/** Só técnicos com alguma atividade no período (prod + improd > 0). */
export function comProducaoNoPeriodo(rows: TechProducao[]): TechProducao[] {
  return rows.filter((r) => r.produtivas + r.improdutivas > 0);
}

/** Média aritmética de produtivas entre técnicos com dado. */
export function mediaProdutivas(rows: TechProducao[]): number | null {
  const withData = comProducaoNoPeriodo(rows);
  if (withData.length === 0) return null;
  return withData.reduce((s, r) => s + r.produtivas, 0) / withData.length;
}

export function farolProducao(rows: TechProducao[]): FarolProducaoRow[] {
  const list = comProducaoNoPeriodo(rows);
  const media = mediaProdutivas(list);
  if (media === null) return [];

  let maxProd = -1;
  for (const r of list) {
    if (r.produtivas > maxProd) maxProd = r.produtivas;
  }

  return [...list]
    .sort(
      (a, b) =>
        b.produtivas - a.produtivas ||
        a.tecnico.localeCompare(b.tecnico, "pt-BR"),
    )
    .map((r) => {
      let nivel: FarolNivel = "sem_dados";
      let rotulo: string | undefined;
      if (media > 0) {
        const ratio = r.produtivas / media;
        if (ratio >= 1) nivel = "verde";
        else if (ratio >= 0.85) nivel = "amarelo";
        else {
          nivel = "vermelho";
          rotulo = "oportunidade de melhoria";
        }
      } else {
        nivel = "verde";
      }
      return {
        tecnico: r.tecnico,
        base: r.base,
        produtivas: r.produtivas,
        mediaEquipe: media,
        nivel,
        destaqueMax: maxProd > 0 && r.produtivas === maxProd,
        rotulo,
      };
    });
}

/** % improdutivas = improd / (prod + improd). Ordena por % desc. */
export function farolImprodutivas(rows: TechProducao[]): FarolTaxaRow[] {
  const list = comProducaoNoPeriodo(rows);
  const taxas: Array<TechProducao & { taxa: number; den: number }> = [];
  for (const r of list) {
    const den = r.produtivas + r.improdutivas;
    taxas.push({ ...r, taxa: r.improdutivas / den, den });
  }
  const media =
    taxas.length === 0
      ? null
      : taxas.reduce((s, t) => s + t.taxa, 0) / taxas.length;

  let maxImp = -1;
  for (const r of list) {
    if (r.improdutivas > maxImp) maxImp = r.improdutivas;
  }

  return taxas
    .map((r) => {
      if (media === null) {
        return {
          tecnico: r.tecnico,
          base: r.base,
          numerador: r.improdutivas,
          denominador: r.den,
          taxa: null as number | null,
          mediaEquipe: null as number | null,
          nivel: "sem_dados" as const,
          destaqueMax: false,
          taxaConfirmada: false,
        };
      }
      const taxa = r.taxa;
      let nivel: FarolNivel = "verde";
      if (taxa > media * 1.25) nivel = "vermelho";
      else if (taxa > media) nivel = "amarelo";
      return {
        tecnico: r.tecnico,
        base: r.base,
        numerador: r.improdutivas,
        denominador: r.den,
        taxa,
        mediaEquipe: media,
        nivel,
        destaqueMax: maxImp > 0 && r.improdutivas === maxImp,
        taxaConfirmada: true,
      };
    })
    .sort(
      (a, b) =>
        (b.taxa ?? -1) - (a.taxa ?? -1) ||
        a.tecnico.localeCompare(b.tecnico, "pt-BR"),
    );
}

export type TechRetorno = {
  tecnico: string;
  retornos: number;
};

/** Casa nome do ranking com ofensor (exato ou contido). */
export function matchRetornosCount(
  techNome: string,
  retMap: Map<string, number>,
): number | null {
  const k = foldNome(techNome);
  if (!k || retMap.size === 0) return null;
  if (retMap.has(k)) return retMap.get(k)!;
  let best: { key: string; v: number; score: number } | null = null;
  for (const [rk, v] of retMap) {
    if (!rk) continue;
    let score = 0;
    if (rk === k) score = 3;
    else if (rk.includes(k) || k.includes(rk)) score = 2;
    else {
      const parts = k.split(" ").filter((p) => p.length > 2);
      const hit = parts.filter((p) => rk.includes(p)).length;
      if (parts.length >= 2 && hit >= Math.min(2, parts.length)) score = 1;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { key: rk, v, score };
    }
  }
  return best ? best.v : null;
}

/**
 * Taxa de retorno = retornos / (prod + improd).
 * Sem casamento com a fonte de retornos do período → taxa null («sem dados»), nunca 0% inventado.
 * Ordena por % desc.
 */
export function farolRetornos(
  producao: TechProducao[],
  retornos: TechRetorno[],
  opts?: { periodoTemRetornosNaFonte: boolean },
): FarolTaxaRow[] {
  const list = comProducaoNoPeriodo(producao);
  const temFonte = opts?.periodoTemRetornosNaFonte === true;

  const retMap = new Map<string, number>();
  for (const r of retornos) {
    const k = foldNome(r.tecnico);
    if (!k || isLabelEspecial(r.tecnico)) continue;
    retMap.set(k, (retMap.get(k) || 0) + r.retornos);
  }

  if (!temFonte || list.length === 0) {
    return list.map((prod) => ({
      tecnico: prod.tecnico,
      base: prod.base,
      numerador: 0,
      denominador: prod.produtivas + prod.improdutivas,
      taxa: null,
      mediaEquipe: null,
      nivel: "sem_dados" as const,
      destaqueMax: false,
      taxaConfirmada: false,
    }));
  }

  const draft: Array<{
    tecnico: string;
    base: string;
    retornos: number;
    den: number;
    taxa: number;
  }> = [];

  for (const prod of list) {
    const den = prod.produtivas + prod.improdutivas;
    const matched = matchRetornosCount(prod.tecnico, retMap);
    // Sem linha no ofensor = 0 retornos confirmado (fonte do período não vazia).
    const ret = matched === null ? 0 : matched;
    draft.push({
      tecnico: prod.tecnico,
      base: prod.base,
      retornos: ret,
      den,
      taxa: ret / den,
    });
  }

  const media =
    draft.length === 0
      ? null
      : draft.reduce((s, t) => s + t.taxa, 0) / draft.length;

  let maxRet = -1;
  for (const d of draft) {
    if (d.retornos > maxRet) maxRet = d.retornos;
  }

  return draft
    .map((d) => {
      let nivel: FarolNivel = "sem_dados";
      if (media !== null) {
        if (d.taxa > media * 1.25) nivel = "vermelho";
        else if (d.taxa > media) nivel = "amarelo";
        else nivel = "verde";
      }
      return {
        tecnico: d.tecnico,
        base: d.base,
        numerador: d.retornos,
        denominador: d.den,
        taxa: d.taxa,
        mediaEquipe: media,
        nivel,
        destaqueMax: maxRet > 0 && d.retornos === maxRet,
        taxaConfirmada: true,
      };
    })
    .sort(
      (a, b) =>
        (b.taxa ?? -1) - (a.taxa ?? -1) ||
        a.tecnico.localeCompare(b.tecnico, "pt-BR"),
    );
}

export function foldNome(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isLabelEspecial(s: string): boolean {
  const u = foldNome(s);
  return (
    !u ||
    u.includes("SEM HISTORICO") ||
    u.includes("NAO INFORMADO") ||
    u.includes("NAO IDENTIFICADO")
  );
}

/** Conta dias com atividade a partir dos blocos IAT (prod ∪ improd). */
export function diasTrabalhadosPorTecnico(
  blocos: IatBlock[] | undefined,
  baseFilter: string,
): Map<string, number> {
  const out = new Map<string, number>();
  if (!blocos?.length) return out;

  const daySets = new Map<string, Set<number>>();
  for (const b of blocos) {
    if (baseFilter !== "TOTAL") {
      const ok =
        b.base === baseFilter ||
        (baseFilter === "PORTO ALEGRE" &&
          b.base.toUpperCase().includes("PORTO"));
      if (!ok) continue;
    }
    for (const t of b.tecnicos) {
      const key = foldNome(t.tecnico);
      if (!key) continue;
      let set = daySets.get(key);
      if (!set) {
        set = new Set();
        daySets.set(key, set);
      }
      t.dias.forEach((v, i) => {
        if (v > 0) set!.add(i);
      });
      if (!out.has(key)) {
        // guarda nome canônico via primeiro visto — Map separado
      }
    }
  }
  for (const [key, set] of daySets) {
    out.set(key, set.size);
  }
  return out;
}

export function anexarDiasTrabalhados(
  rows: TechProducao[],
  diasMap: Map<string, number>,
): TechProducao[] {
  return rows.map((r) => ({
    ...r,
    diasTrabalhados: diasMap.get(foldNome(r.tecnico)) ?? null,
  }));
}

/** YM de referência "hoje" em America/Sao_Paulo. */
export function ymHojeSaoPaulo(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = fmt.formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

export function diaHojeSaoPaulo(now = new Date()): number {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
  });
  return Number(fmt.format(now));
}

export function mesEmAndamento(
  ymAtual: string | null,
  now = new Date(),
): boolean {
  if (!ymAtual || !isMesYm(ymAtual)) return false;
  return ymAtual === ymHojeSaoPaulo(now);
}

/**
 * Tendência: só técnicos com produção no mês atual.
 * Mês em andamento: compara média/dia; queda → «parcial» (cinza), não vermelho.
 * Mês fechado: regra absoluta de produtivas.
 * Ordena por variação desc.
 */
export function tendenciaProd(
  atual: TechProducao[],
  anterior: TechProducao[] | null,
  opts?: { mesParcial?: boolean },
): TendenciaTech[] {
  const list = comProducaoNoPeriodo(atual);
  const parcial = opts?.mesParcial === true;
  const prev = new Map(
    (anterior || []).map((a) => [foldNome(a.tecnico), a] as const),
  );

  const out: TendenciaTech[] = [];
  for (const a of list) {
    const b = prev.get(foldNome(a.tecnico));
    const avProd =
      a.produtivas + a.improdutivas > 0 ? a.produtivas : null;
    const bvProd =
      b && b.produtivas + b.improdutivas > 0 ? b.produtivas : null;

    if (parcial) {
      const diasA = a.diasTrabalhados && a.diasTrabalhados > 0 ? a.diasTrabalhados : null;
      const diasB =
        b?.diasTrabalhados && b.diasTrabalhados > 0 ? b.diasTrabalhados : null;
      const mediaA =
        avProd !== null && diasA ? avProd / diasA : null;
      const mediaB =
        bvProd !== null && diasB ? bvProd / diasB : null;
      let direcao: TendenciaDir = "sem_dados";
      let variacao: number | null = null;
      if (mediaA !== null && mediaB !== null) {
        variacao = mediaA - mediaB;
        if (mediaA > mediaB) direcao = "alta";
        else if (mediaA < mediaB) direcao = "parcial";
        else direcao = "estavel";
      }
      out.push({
        tecnico: a.tecnico,
        atual: mediaA,
        anterior: mediaB,
        variacao,
        direcao,
        parcial: true,
      });
      continue;
    }

    let direcao: TendenciaDir = "sem_dados";
    let variacao: number | null = null;
    if (avProd !== null && bvProd !== null) {
      variacao = avProd - bvProd;
      if (avProd > bvProd) direcao = "alta";
      else if (avProd < bvProd) direcao = "baixa";
      else direcao = "estavel";
    }
    out.push({
      tecnico: a.tecnico,
      atual: avProd,
      anterior: bvProd,
      variacao,
      direcao,
      parcial: false,
    });
  }

  return out.sort(
    (a, b) =>
      (b.variacao ?? Number.NEGATIVE_INFINITY) -
        (a.variacao ?? Number.NEGATIVE_INFINITY) ||
      a.tecnico.localeCompare(b.tecnico, "pt-BR"),
  );
}

/** Ano da série mensal a partir do filtro atual. */
export function anoDaSerie(
  periodo: string,
  mesesDisponiveis: string[],
): string | null {
  const p = parsePeriodo(periodo);
  if (p.kind === "ano" || p.kind === "mes") return p.ano;
  const sorted = dedupeMeses(mesesDisponiveis);
  if (sorted.length === 0) return null;
  return sorted[sorted.length - 1].slice(0, 4);
}

/** Par (mês atual, mês anterior) para tendência. */
export function mesesComparacao(
  periodo: string,
  mesesDisponiveis: string[],
): { atual: string | null; anterior: string | null } {
  const fonte = dedupeMeses(mesesDisponiveis);
  const p = normalizeMesParam(periodo);

  if (isMesYm(p)) {
    const idx = fonte.indexOf(p);
    if (idx >= 0) {
      return {
        atual: p,
        anterior: idx > 0 ? fonte[idx - 1] : prevCalendarYm(p),
      };
    }
    return { atual: p, anterior: prevCalendarYm(p) };
  }

  let pool = fonte;
  if (isAnoOnly(p)) pool = fonte.filter((m) => m.startsWith(`${p}-`));
  if (pool.length === 0) return { atual: null, anterior: null };
  const atual = pool[pool.length - 1];
  const idx = fonte.indexOf(atual);
  const anterior =
    idx > 0 ? fonte[idx - 1] : pool.length > 1 ? pool[pool.length - 2] : null;
  return { atual, anterior };
}

export function prevCalendarYm(ym: string): string | null {
  if (!isMesYm(ym)) return null;
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  if (m <= 1) return `${y - 1}-12`;
  return `${y}-${pad2(m - 1)}`;
}

/** Meses YYYY-MM do ano, deduplicados e ordenados. */
export function mesesDoAno(
  ano: string,
  mesesDisponiveis: string[],
): string[] {
  return dedupeMeses(mesesDisponiveis).filter((m) => m.startsWith(`${ano}-`));
}

export function dedupeMeses(mesesDisponiveis: string[]): string[] {
  const set = new Set<string>();
  for (const raw of mesesDisponiveis) {
    const n = normalizeMesParam(String(raw || ""));
    if (isMesYm(n)) set.add(n);
  }
  return [...set].sort();
}

export function labelYmCurto(ym: string): string {
  if (!isMesYm(ym)) return ym;
  const m = Number(ym.slice(5, 7));
  return `${MES_SHORT[m] || ym.slice(5)}/${ym.slice(2, 4)}`;
}

export function fmtPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "sem dados";
  return `${(Math.round(n * 1000) / 10).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "sem dados";
  return n.toLocaleString("pt-BR", {
    maximumFractionDigits: 2,
  });
}

export function isPeriodoTotal(periodo: string): boolean {
  return isTotal(periodo);
}

/** Dias do mês anterior (fechado) para média diária — fallback se blocos sem dia. */
export function diasNoMesYm(ym: string): number | null {
  if (!isMesYm(ym)) return null;
  return daysInMonth(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)));
}

/** Estatísticas mensais para gráfico + cartões de média. */
export type MesAtividadeStats = {
  ym: string;
  nTecnicos: number;
  sumProdutivas: number;
  sumImprodutivas: number;
  /** null = sem linhas de retorno na fonte naquele mês. */
  sumRetornos: number | null;
  /** Média de dias trabalhados entre técnicos com atividade. */
  mediaDiasTrabalhados: number | null;
};

export function mediaPorTecnico(
  total: number | null,
  nTecnicos: number,
): number | null {
  if (total === null || !Number.isFinite(total) || nTecnicos <= 0) return null;
  return total / nTecnicos;
}

export function statsFromRanking(
  ym: string,
  ranking: TechProducao[],
  retornos: TechRetorno[] | null,
  temRetornosNaFonte: boolean,
): MesAtividadeStats {
  const list = comProducaoNoPeriodo(ranking);
  const n = list.length;
  const sumProdutivas = list.reduce((s, r) => s + r.produtivas, 0);
  const sumImprodutivas = list.reduce((s, r) => s + r.improdutivas, 0);
  const dias = list
    .map((r) => r.diasTrabalhados)
    .filter((d): d is number => typeof d === "number" && d > 0);
  const mediaDiasTrabalhados =
    dias.length > 0 ? dias.reduce((s, d) => s + d, 0) / dias.length : null;

  let sumRetornos: number | null = null;
  if (temRetornosNaFonte && retornos) {
    const retMap = new Map<string, number>();
    for (const r of retornos) {
      const k = foldNome(r.tecnico);
      if (!k || isLabelEspecial(r.tecnico)) continue;
      retMap.set(k, (retMap.get(k) || 0) + r.retornos);
    }
    let sum = 0;
    for (const t of list) {
      const m = matchRetornosCount(t.tecnico, retMap);
      sum += m === null ? 0 : m;
    }
    sumRetornos = sum;
  }

  return {
    ym,
    nTecnicos: n,
    sumProdutivas,
    sumImprodutivas,
    sumRetornos,
    mediaDiasTrabalhados,
  };
}

export type MediaCartaoKind = "produtivas" | "improdutivas" | "retornos";

export type MediaCartao = {
  kind: MediaCartaoKind;
  label: string;
  mediaMes: number | null;
  mediaAno: number | null;
  direcao: TendenciaDir;
  /** Diferença (mes − ano) na unidade de comparação. */
  variacao: number | null;
  nivel: FarolNivel;
  rotulo?: string;
  parcial: boolean;
};

function metricFromStats(
  s: MesAtividadeStats,
  kind: MediaCartaoKind,
): number | null {
  if (s.nTecnicos <= 0) return null;
  if (kind === "produtivas") return mediaPorTecnico(s.sumProdutivas, s.nTecnicos);
  if (kind === "improdutivas")
    return mediaPorTecnico(s.sumImprodutivas, s.nTecnicos);
  if (s.sumRetornos === null) return null;
  return mediaPorTecnico(s.sumRetornos, s.nTecnicos);
}

/** Média das médias mensais dos meses fechados do ano. */
export function mediaAnoMesesFechados(
  series: MesAtividadeStats[],
  kind: MediaCartaoKind,
  now = new Date(),
): number | null {
  const fechados = series.filter(
    (s) => !mesEmAndamento(s.ym, now) && s.nTecnicos > 0,
  );
  const vals: number[] = [];
  for (const s of fechados) {
    const v = metricFromStats(s, kind);
    if (v !== null) vals.push(v);
  }
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function mediaDiasAnoFechados(
  series: MesAtividadeStats[],
  now = new Date(),
): number | null {
  const dias = series
    .filter((s) => !mesEmAndamento(s.ym, now))
    .map((s) => s.mediaDiasTrabalhados)
    .filter((d): d is number => typeof d === "number" && d > 0);
  if (dias.length === 0) return null;
  return dias.reduce((a, b) => a + b, 0) / dias.length;
}

/**
 * Cartão de média do mês vs média mensal do ano (meses fechados).
 * Mês aberto: compara média/dia; queda → parcial (cinza), sem vermelho.
 */
export function buildMediaCartao(
  kind: MediaCartaoKind,
  mesStats: MesAtividadeStats | null,
  seriesAno: MesAtividadeStats[],
  opts?: { mesParcial?: boolean; now?: Date },
): MediaCartao {
  const labels: Record<MediaCartaoKind, string> = {
    produtivas: "Produtivas",
    improdutivas: "Improdutivas",
    retornos: "Retornos",
  };
  const now = opts?.now;
  const parcial = opts?.mesParcial === true;
  const mediaMes = mesStats ? metricFromStats(mesStats, kind) : null;
  const mediaAno = mediaAnoMesesFechados(seriesAno, kind, now);

  if (mediaMes === null || mediaAno === null) {
    return {
      kind,
      label: labels[kind],
      mediaMes,
      mediaAno,
      direcao: "sem_dados",
      variacao: null,
      nivel: "sem_dados",
      parcial,
    };
  }

  let cmpMes = mediaMes;
  let cmpAno = mediaAno;
  if (parcial) {
    const diasMes =
      mesStats?.mediaDiasTrabalhados && mesStats.mediaDiasTrabalhados > 0
        ? mesStats.mediaDiasTrabalhados
        : diaHojeSaoPaulo(now);
    const diasAno = mediaDiasAnoFechados(seriesAno, now) ?? diasMes;
    cmpMes = mediaMes / diasMes;
    cmpAno = mediaAno / diasAno;
  }

  const variacao = cmpMes - cmpAno;
  const ratio = cmpAno !== 0 ? cmpMes / cmpAno : null;

  let direcao: TendenciaDir = "estavel";
  if (variacao > 0) direcao = "alta";
  else if (variacao < 0) direcao = parcial ? "parcial" : "baixa";

  let nivel: FarolNivel = "sem_dados";
  let rotulo: string | undefined;

  if (kind === "produtivas") {
    if (ratio === null) nivel = "sem_dados";
    else if (ratio >= 1) nivel = "verde";
    else if (ratio >= 0.85) nivel = "amarelo";
    else {
      // Mês aberto: queda não vira vermelho
      if (parcial && variacao < 0) {
        nivel = "amarelo";
        direcao = "parcial";
      } else {
        nivel = "vermelho";
        rotulo = "oportunidade de melhoria";
      }
    }
  } else {
    // Improdutivas / retornos: menor é melhor
    if (ratio === null) nivel = "sem_dados";
    else if (ratio <= 1) nivel = "verde";
    else if (ratio <= 1.25) nivel = "amarelo";
    else {
      if (parcial) {
        nivel = "amarelo";
        direcao = "parcial";
      } else {
        nivel = "vermelho";
      }
    }
  }

  return {
    kind,
    label: labels[kind],
    mediaMes,
    mediaAno,
    direcao,
    variacao,
    nivel,
    rotulo,
    parcial,
  };
}

/** Métricas de um técnico em um mês (só quem tem atividade). */
export type TechMesMetric = {
  tecnico: string;
  produtivas: number;
  improdutivas: number;
  /** null = sem linhas de retorno na fonte naquele mês. */
  retornos: number | null;
  diasTrabalhados: number | null;
};

export type MesTechBundle = {
  ym: string;
  stats: MesAtividadeStats;
  techs: TechMesMetric[];
};

export function techMetricsFromRanking(
  ranking: TechProducao[],
  retornos: TechRetorno[] | null,
  temRetornosNaFonte: boolean,
): TechMesMetric[] {
  const list = comProducaoNoPeriodo(ranking);
  const retMap = new Map<string, number>();
  if (temRetornosNaFonte && retornos) {
    for (const r of retornos) {
      const k = foldNome(r.tecnico);
      if (!k || isLabelEspecial(r.tecnico)) continue;
      retMap.set(k, (retMap.get(k) || 0) + r.retornos);
    }
  }
  return list.map((t) => {
    let retornosVal: number | null = null;
    if (temRetornosNaFonte) {
      const m = matchRetornosCount(t.tecnico, retMap);
      retornosVal = m === null ? 0 : m;
    }
    return {
      tecnico: t.tecnico,
      produtivas: t.produtivas,
      improdutivas: t.improdutivas,
      retornos: retornosVal,
      diasTrabalhados:
        typeof t.diasTrabalhados === "number" && t.diasTrabalhados > 0
          ? t.diasTrabalhados
          : null,
    };
  });
}

export function bundleFromRanking(
  ym: string,
  ranking: TechProducao[],
  retornos: TechRetorno[] | null,
  temRetornosNaFonte: boolean,
): MesTechBundle {
  return {
    ym,
    stats: statsFromRanking(ym, ranking, retornos, temRetornosNaFonte),
    techs: techMetricsFromRanking(ranking, retornos, temRetornosNaFonte),
  };
}

export type MetricCell = {
  mes: number | null;
  ano: number | null;
  direcao: TendenciaDir;
  variacao: number | null;
  nivel: FarolNivel;
  rotulo?: string;
};

export type MediaTecnicoRow = {
  tecnico: string;
  produtivas: MetricCell;
  improdutivas: MetricCell;
  retornos: MetricCell;
  parcial: boolean;
};

function valorTech(
  t: TechMesMetric,
  kind: MediaCartaoKind,
): number | null {
  if (kind === "produtivas") return t.produtivas;
  if (kind === "improdutivas") return t.improdutivas;
  return t.retornos;
}

/** Média mensal do técnico nos meses fechados do ano (só meses em que ele produziu). */
export function mediaAnoDoTecnico(
  tecnico: string,
  bundles: MesTechBundle[],
  kind: MediaCartaoKind,
  now = new Date(),
): number | null {
  const key = foldNome(tecnico);
  const vals: number[] = [];
  for (const b of bundles) {
    if (mesEmAndamento(b.ym, now)) continue;
    const t = b.techs.find((x) => foldNome(x.tecnico) === key);
    if (!t) continue;
    if (t.produtivas + t.improdutivas <= 0) continue;
    const v = valorTech(t, kind);
    if (v === null) continue;
    vals.push(v);
  }
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function mediaDiasAnoDoTecnico(
  tecnico: string,
  bundles: MesTechBundle[],
  now = new Date(),
): number | null {
  const key = foldNome(tecnico);
  const dias: number[] = [];
  for (const b of bundles) {
    if (mesEmAndamento(b.ym, now)) continue;
    const t = b.techs.find((x) => foldNome(x.tecnico) === key);
    if (!t?.diasTrabalhados || t.diasTrabalhados <= 0) continue;
    dias.push(t.diasTrabalhados);
  }
  if (dias.length === 0) return null;
  return dias.reduce((a, b) => a + b, 0) / dias.length;
}

/** Farol do valor do técnico vs média da equipe no mês. */
export function farolVsMediaEquipe(
  kind: MediaCartaoKind,
  valor: number | null,
  mediaEquipe: number | null,
  opts?: { mesParcial?: boolean; quedaVsAno?: boolean },
): { nivel: FarolNivel; rotulo?: string } {
  if (valor === null || mediaEquipe === null || !Number.isFinite(mediaEquipe)) {
    return { nivel: "sem_dados" };
  }
  const parcial = opts?.mesParcial === true;
  const queda = opts?.quedaVsAno === true;

  if (kind === "produtivas") {
    if (mediaEquipe === 0) {
      return { nivel: valor >= 0 ? "verde" : "sem_dados" };
    }
    const ratio = valor / mediaEquipe;
    if (ratio >= 1) return { nivel: "verde" };
    if (ratio >= 0.85) return { nivel: "amarelo" };
    if (parcial && queda) return { nivel: "amarelo" };
    return { nivel: "vermelho", rotulo: "oportunidade de melhoria" };
  }

  if (mediaEquipe === 0) {
    return { nivel: valor <= 0 ? "verde" : "vermelho" };
  }
  const ratio = valor / mediaEquipe;
  if (ratio <= 1) return { nivel: "verde" };
  if (ratio <= 1.25) return { nivel: "amarelo" };
  if (parcial) return { nivel: "amarelo" };
  return { nivel: "vermelho" };
}

function buildMetricCell(args: {
  kind: MediaCartaoKind;
  valorMes: number | null;
  mediaAno: number | null;
  mediaEquipe: number | null;
  diasMes: number | null;
  diasAno: number | null;
  mesParcial: boolean;
}): MetricCell {
  const { kind, valorMes, mediaAno, mediaEquipe, diasMes, diasAno, mesParcial } =
    args;

  if (valorMes === null) {
    return {
      mes: null,
      ano: mediaAno,
      direcao: "sem_dados",
      variacao: null,
      nivel: "sem_dados",
    };
  }

  let cmpMes = valorMes;
  let cmpAno = mediaAno;
  let direcao: TendenciaDir = "sem_dados";
  let variacao: number | null = null;

  if (mediaAno !== null) {
    if (mesParcial) {
      const dMes = diasMes && diasMes > 0 ? diasMes : diaHojeSaoPaulo();
      const dAno = diasAno && diasAno > 0 ? diasAno : dMes;
      cmpMes = valorMes / dMes;
      cmpAno = mediaAno / dAno;
    }
    variacao = cmpMes - (cmpAno as number);
    if (variacao > 0) direcao = "alta";
    else if (variacao < 0) direcao = mesParcial ? "parcial" : "baixa";
    else direcao = "estavel";
  }

  const farol = farolVsMediaEquipe(kind, valorMes, mediaEquipe, {
    mesParcial,
    quedaVsAno: variacao !== null && variacao < 0,
  });

  return {
    mes: valorMes,
    ano: mediaAno,
    direcao,
    variacao,
    nivel: farol.nivel,
    rotulo: farol.rotulo,
  };
}

/**
 * Tabela «Média por técnico»: mês vs média dele nos meses fechados;
 * farol vs média da equipe no mês; ordem por produtivas desc.
 */
export function buildMediaPorTecnicoRows(
  ymMes: string,
  bundles: MesTechBundle[],
  opts?: { mesParcial?: boolean; now?: Date },
): MediaTecnicoRow[] {
  const now = opts?.now;
  const mesParcial = opts?.mesParcial === true;
  const bundleMes = bundles.find((b) => b.ym === ymMes);
  if (!bundleMes || bundleMes.techs.length === 0) return [];

  const mediaEqProd = mediaPorTecnico(
    bundleMes.stats.sumProdutivas,
    bundleMes.stats.nTecnicos,
  );
  const mediaEqImp = mediaPorTecnico(
    bundleMes.stats.sumImprodutivas,
    bundleMes.stats.nTecnicos,
  );
  const mediaEqRet =
    bundleMes.stats.sumRetornos === null
      ? null
      : mediaPorTecnico(bundleMes.stats.sumRetornos, bundleMes.stats.nTecnicos);

  const rows: MediaTecnicoRow[] = bundleMes.techs.map((t) => {
    const anoProd = mediaAnoDoTecnico(t.tecnico, bundles, "produtivas", now);
    const anoImp = mediaAnoDoTecnico(t.tecnico, bundles, "improdutivas", now);
    const anoRet = mediaAnoDoTecnico(t.tecnico, bundles, "retornos", now);
    const diasAno = mediaDiasAnoDoTecnico(t.tecnico, bundles, now);

    return {
      tecnico: t.tecnico,
      parcial: mesParcial,
      produtivas: buildMetricCell({
        kind: "produtivas",
        valorMes: t.produtivas,
        mediaAno: anoProd,
        mediaEquipe: mediaEqProd,
        diasMes: t.diasTrabalhados,
        diasAno,
        mesParcial,
      }),
      improdutivas: buildMetricCell({
        kind: "improdutivas",
        valorMes: t.improdutivas,
        mediaAno: anoImp,
        mediaEquipe: mediaEqImp,
        diasMes: t.diasTrabalhados,
        diasAno,
        mesParcial,
      }),
      retornos: buildMetricCell({
        kind: "retornos",
        valorMes: t.retornos,
        mediaAno: anoRet,
        mediaEquipe: mediaEqRet,
        diasMes: t.diasTrabalhados,
        diasAno,
        mesParcial,
      }),
    };
  });

  return rows.sort(
    (a, b) =>
      (b.produtivas.mes ?? -1) - (a.produtivas.mes ?? -1) ||
      a.tecnico.localeCompare(b.tecnico, "pt-BR"),
  );
}
