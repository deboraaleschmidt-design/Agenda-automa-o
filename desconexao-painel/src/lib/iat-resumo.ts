/** Faróis e séries do Resumo IAT — só a partir de ranking/retornos reais. */

import {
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
  taxa: number | null;
  mediaEquipe: number | null;
  nivel: FarolNivel;
  destaqueMax: boolean;
};

export type TendenciaDir = "alta" | "baixa" | "estavel" | "sem_dados";

export type TendenciaTech = {
  tecnico: string;
  atual: number | null;
  anterior: number | null;
  direcao: TendenciaDir;
};

export type PontoMensal = {
  ym: string;
  label: string;
  produtivas: number | null;
};

/** Média aritmética de produtivas entre técnicos com dado (total > 0). */
export function mediaProdutivas(rows: TechProducao[]): number | null {
  const withData = rows.filter((r) => r.produtivas + r.improdutivas > 0);
  if (withData.length === 0) return null;
  return withData.reduce((s, r) => s + r.produtivas, 0) / withData.length;
}

export function farolProducao(rows: TechProducao[]): FarolProducaoRow[] {
  const media = mediaProdutivas(rows);
  if (media === null) {
    return rows.map((r) => ({
      tecnico: r.tecnico,
      base: r.base,
      produtivas: r.produtivas,
      mediaEquipe: null,
      nivel: "sem_dados" as const,
      destaqueMax: false,
    }));
  }

  let maxProd = -1;
  for (const r of rows) {
    if (r.produtivas > maxProd) maxProd = r.produtivas;
  }

  return [...rows]
    .sort(
      (a, b) =>
        b.produtivas - a.produtivas || a.tecnico.localeCompare(b.tecnico, "pt-BR"),
    )
    .map((r) => {
      const temDado = r.produtivas + r.improdutivas > 0;
      let nivel: FarolNivel = "sem_dados";
      let rotulo: string | undefined;
      if (temDado && media > 0) {
        const ratio = r.produtivas / media;
        if (ratio >= 1) nivel = "verde";
        else if (ratio >= 0.85) nivel = "amarelo";
        else {
          nivel = "vermelho";
          rotulo = "oportunidade de melhoria";
        }
      } else if (temDado && media === 0) {
        nivel = r.produtivas >= 0 ? "verde" : "sem_dados";
      }
      return {
        tecnico: r.tecnico,
        base: r.base,
        produtivas: r.produtivas,
        mediaEquipe: media,
        nivel,
        destaqueMax: temDado && maxProd >= 0 && r.produtivas === maxProd && maxProd > 0,
        rotulo,
      };
    });
}

/** % improdutivas = improd / (prod + improd). Farol: verde ≤ média; amarelo ≤ 1,25×; vermelho > 1,25×. */
export function farolImprodutivas(rows: TechProducao[]): FarolTaxaRow[] {
  const taxas: Array<TechProducao & { taxa: number; den: number }> = [];
  for (const r of rows) {
    const den = r.produtivas + r.improdutivas;
    if (den <= 0) continue;
    taxas.push({ ...r, taxa: r.improdutivas / den, den });
  }
  const media =
    taxas.length === 0
      ? null
      : taxas.reduce((s, t) => s + t.taxa, 0) / taxas.length;

  let maxImp = -1;
  for (const r of rows) {
    if (r.improdutivas > maxImp) maxImp = r.improdutivas;
  }

  return [...rows]
    .sort(
      (a, b) =>
        b.improdutivas - a.improdutivas ||
        a.tecnico.localeCompare(b.tecnico, "pt-BR"),
    )
    .map((r) => {
      const den = r.produtivas + r.improdutivas;
      if (den <= 0 || media === null) {
        return {
          tecnico: r.tecnico,
          base: r.base,
          numerador: r.improdutivas,
          denominador: den,
          taxa: null,
          mediaEquipe: media,
          nivel: "sem_dados" as const,
          destaqueMax: false,
        };
      }
      const taxa = r.improdutivas / den;
      let nivel: FarolNivel = "verde";
      if (taxa > media * 1.25) nivel = "vermelho";
      else if (taxa > media) nivel = "amarelo";
      return {
        tecnico: r.tecnico,
        base: r.base,
        numerador: r.improdutivas,
        denominador: den,
        taxa,
        mediaEquipe: media,
        nivel,
        destaqueMax: maxImp > 0 && r.improdutivas === maxImp,
      };
    });
}

export type TechRetorno = {
  tecnico: string;
  retornos: number;
};

/**
 * Taxa de retorno = retornos / (prod + improd) do mesmo técnico no período.
 * Lista = técnicos da produção (já filtrados por base); retornos só por nome.
 */
export function farolRetornos(
  producao: TechProducao[],
  retornos: TechRetorno[],
): FarolTaxaRow[] {
  const retMap = new Map<string, number>();
  for (const r of retornos) {
    const k = foldNome(r.tecnico);
    if (!k || isLabelEspecial(r.tecnico)) continue;
    retMap.set(k, (retMap.get(k) || 0) + r.retornos);
  }

  const draft: Array<{
    tecnico: string;
    base: string;
    retornos: number;
    den: number;
    taxa: number | null;
  }> = [];
  const taxasValidas: number[] = [];

  for (const prod of producao) {
    const key = foldNome(prod.tecnico);
    const ret = retMap.get(key) || 0;
    const den = prod.produtivas + prod.improdutivas;
    if (den <= 0) {
      draft.push({
        tecnico: prod.tecnico,
        base: prod.base,
        retornos: ret,
        den: 0,
        taxa: null,
      });
    } else {
      const taxa = ret / den;
      draft.push({
        tecnico: prod.tecnico,
        base: prod.base,
        retornos: ret,
        den,
        taxa,
      });
      taxasValidas.push(taxa);
    }
  }

  const media =
    taxasValidas.length === 0
      ? null
      : taxasValidas.reduce((s, t) => s + t, 0) / taxasValidas.length;

  let maxRet = -1;
  for (const d of draft) {
    if (d.retornos > maxRet) maxRet = d.retornos;
  }

  const rows: FarolTaxaRow[] = draft.map((d) => {
    let nivel: FarolNivel = "sem_dados";
    if (d.taxa !== null && media !== null) {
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
    };
  });

  return rows.sort(
    (a, b) =>
      b.numerador - a.numerador || a.tecnico.localeCompare(b.tecnico, "pt-BR"),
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

export function tendenciaProd(
  atual: TechProducao[],
  anterior: TechProducao[] | null,
): TendenciaTech[] {
  if (!anterior) {
    return atual.map((a) => ({
      tecnico: a.tecnico,
      atual: a.produtivas + a.improdutivas > 0 ? a.produtivas : null,
      anterior: null,
      direcao: "sem_dados" as const,
    }));
  }
  const prev = new Map(anterior.map((a) => [foldNome(a.tecnico), a]));
  const nomes = new Set([
    ...atual.map((a) => foldNome(a.tecnico)),
    ...anterior.map((a) => foldNome(a.tecnico)),
  ]);
  const out: TendenciaTech[] = [];
  for (const key of nomes) {
    const a = atual.find((x) => foldNome(x.tecnico) === key);
    const b = prev.get(key);
    const tecnico = a?.tecnico || b?.tecnico || key;
    const av =
      a && a.produtivas + a.improdutivas > 0 ? a.produtivas : null;
    const bv =
      b && b.produtivas + b.improdutivas > 0 ? b.produtivas : null;
    let direcao: TendenciaDir = "sem_dados";
    if (av !== null && bv !== null) {
      if (av > bv) direcao = "alta";
      else if (av < bv) direcao = "baixa";
      else direcao = "estavel";
    }
    out.push({ tecnico, atual: av, anterior: bv, direcao });
  }
  return out.sort((a, b) => a.tecnico.localeCompare(b.tecnico, "pt-BR"));
}

/** Ano da série mensal a partir do filtro atual. */
export function anoDaSerie(
  periodo: string,
  mesesDisponiveis: string[],
): string | null {
  const p = parsePeriodo(periodo);
  if (p.kind === "ano" || p.kind === "mes") return p.ano;
  const sorted = [...mesesDisponiveis]
    .map((m) => normalizeMesParam(m))
    .filter((m) => isMesYm(m))
    .sort();
  if (sorted.length === 0) return null;
  return sorted[sorted.length - 1].slice(0, 4);
}

/** Par (mês atual, mês anterior) para tendência. */
export function mesesComparacao(
  periodo: string,
  mesesDisponiveis: string[],
): { atual: string | null; anterior: string | null } {
  const fonte = [...mesesDisponiveis]
    .map((m) => normalizeMesParam(m))
    .filter((m) => isMesYm(m))
    .sort();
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

  // TOTAL ou ano: último mês com dados (no ano, se ano) vs anterior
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

export function mesesDoAno(
  ano: string,
  mesesDisponiveis: string[],
): string[] {
  return [...mesesDisponiveis]
    .map((m) => normalizeMesParam(m))
    .filter((m) => isMesYm(m) && m.startsWith(`${ano}-`))
    .sort();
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
  return n.toLocaleString("pt-BR");
}

export function isPeriodoTotal(periodo: string): boolean {
  return isTotal(periodo);
}
