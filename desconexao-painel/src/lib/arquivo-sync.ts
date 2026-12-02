import { cacheGet, cacheSet, CACHE_TTL_MS } from "./memory-cache";
import { normalizeMesParam, pad2, unionMeses } from "./periodo";
import { SPREADSHEET_D1_ID } from "./types";

export type ArquivoEntry = {
  mes: string;
  id: string;
  link: string;
  nome: string;
  verificado: boolean;
  obs: string;
};

export type ArquivoContext = {
  mesTrabalho: string | null;
  fechados: Map<string, ArquivoEntry>;
  pgmMeses: string[];
  mesesDisponiveis: string[];
  erro?: string;
};

export type ResolvedMesSource = {
  kind: "trabalho" | "fechado";
  mes: string;
  spreadsheetId: string;
  fechado: ArquivoEntry | null;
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

function extractSheetIdFromLink(link: string): string {
  const m = link.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
  return m ? m[1] : "";
}

const MONTH_PT_NUM: Record<string, number> = {
  JANEIRO: 1,
  FEVEREIRO: 2,
  MARCO: 3,
  ABRIL: 4,
  MAIO: 5,
  JUNHO: 6,
  JULHO: 7,
  AGOSTO: 8,
  SETEMBRO: 9,
  OUTUBRO: 10,
  NOVEMBRO: 11,
  DEZEMBRO: 12,
};

export function detectMesFromText(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const normalized = normalizeMesParam(s);
  if (/^\d{4}-\d{2}$/.test(normalized)) return normalized;

  const u = fold(s);
  const yMatch = u.match(/\b(20\d{2})\b/);
  const y = yMatch ? Number(yMatch[1]) : 0;
  for (const [name, num] of Object.entries(MONTH_PT_NUM)) {
    if (u.includes(name) && y > 2000) {
      return `${y}-${pad2(num)}`;
    }
  }
  return null;
}

/**
 * Parser puro da aba ARQUIVO!A1:L da planilha TESTE ao vivo.
 * - Várias linhas para o mesmo mês → vale a última.
 * - Só conta como fechado quando VERIFICADO === "SIM" e há ID válido.
 */
export function parseArquivoRows(rows: unknown[][]): {
  allByMes: Map<string, ArquivoEntry>;
  fechados: Map<string, ArquivoEntry>;
} {
  const allByMes = new Map<string, ArquivoEntry>();
  if (!rows.length) return { allByMes, fechados: new Map() };

  let headerIdx = -1;
  let colMes = -1;
  let colLink = -1;
  let colNome = -1;
  let colVerif = -1;
  let colId = -1;
  let colObs = -1;

  for (let i = 0; i < Math.min(8, rows.length); i++) {
    const row = rows[i] || [];
    const headers = row.map(fold);
    const hasMes = headers.findIndex((h) => h === "MES" || h.startsWith("MES "));
    const hasVerif = headers.findIndex((h) => h.includes("VERIFICADO"));
    const hasId = headers.findIndex(
      (h) => h === "ID DO ARQUIVO" || h === "ID",
    );
    if (hasMes >= 0 && (hasVerif >= 0 || hasId >= 0)) {
      headerIdx = i;
      colMes = hasMes;
      colLink = headers.findIndex(
        (h) => h.includes("LINK") || (h.includes("ARQUIVO") && !h.includes("NOME") && !h.includes("ID")),
      );
      colNome = headers.findIndex((h) => h.includes("NOME"));
      colVerif = hasVerif;
      colId = hasId;
      colObs = headers.findIndex((h) => h.startsWith("OBS"));
      break;
    }
  }

  if (headerIdx < 0) return { allByMes, fechados: new Map() };

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const rawMes = cell(row, colMes);
    if (!rawMes) continue;
    const mesYm = normalizeMesParam(rawMes);
    if (!/^\d{4}-\d{2}$/.test(mesYm)) continue;

    const link = cell(row, colLink);
    const idRaw = cell(row, colId);
    const id = idRaw || extractSheetIdFromLink(link);
    const nome = cell(row, colNome);
    const verificado = fold(cell(row, colVerif)) === "SIM";
    const obs = cell(row, colObs);

    // Várias linhas do mesmo mês → última prevalece.
    allByMes.set(mesYm, {
      mes: mesYm,
      id,
      link,
      nome,
      verificado,
      obs,
    });
  }

  const fechados = new Map<string, ArquivoEntry>();
  for (const [ym, entry] of allByMes.entries()) {
    if (entry.verificado && entry.id) {
      fechados.set(ym, entry);
    }
  }
  return { allByMes, fechados };
}

export function extractMesesFromAmColumn(rows: unknown[][]): string[] {
  const set = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const raw = cell(rows[i], 0);
    if (!raw || fold(raw).includes("MES")) continue;
    const ym = normalizeMesParam(raw);
    if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
  }
  return [...set].sort();
}

const ARQUIVO_CACHE_KEY = "arquivo:context";

export async function getArquivoContext(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sheets: any,
  refresh = false,
): Promise<ArquivoContext> {
  if (!refresh) {
    const cached = cacheGet<ArquivoContext>(ARQUIVO_CACHE_KEY);
    if (cached) return cached;
  }

  if (!SPREADSHEET_D1_ID) {
    return {
      mesTrabalho: null,
      fechados: new Map(),
      pgmMeses: [],
      mesesDisponiveis: [],
      erro: "GOOGLE_SHEETS_D1_ID não configurado.",
    };
  }

  try {
    const res = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: SPREADSHEET_D1_ID,
      ranges: [
        "ARQUIVO!A1:L",
        "NEUTRA!B2:B2",
        "IAT!A1:A1",
        "'DESCONEXÃO'!A1:A1",
        "'PGM IAT'!A1:A1",
        "'PGM IAT'!AM6:AM",
        "'PGM NEUTRA'!AM6:AM",
      ],
      valueRenderOption: "FORMATTED_VALUE",
    });

    const vrs = res.data.valueRanges || [];
    const arquivoRows = (vrs[0]?.values || []) as unknown[][];
    const neutraB2 = vrs[1]?.values?.[0]?.[0];
    const iatA1 = vrs[2]?.values?.[0]?.[0];
    const desA1 = vrs[3]?.values?.[0]?.[0];
    const pgmA1 = vrs[4]?.values?.[0]?.[0];
    const pgmIatAm = (vrs[5]?.values || []) as unknown[][];
    const pgmNeutraAm = (vrs[6]?.values || []) as unknown[][];

    const { fechados } = parseArquivoRows(arquivoRows);
    const mesTrabalho =
      detectMesFromText(neutraB2) ||
      detectMesFromText(iatA1) ||
      detectMesFromText(desA1) ||
      detectMesFromText(pgmA1) ||
      null;

    const pgmMeses = unionMeses(
      extractMesesFromAmColumn(pgmIatAm),
      extractMesesFromAmColumn(pgmNeutraAm),
    );

    const mesesDisponiveis = unionMeses(
      mesTrabalho ? [mesTrabalho] : [],
      fechados.keys(),
      pgmMeses,
    );

    const ctx: ArquivoContext = {
      mesTrabalho,
      fechados,
      pgmMeses,
      mesesDisponiveis,
    };
    cacheSet(ARQUIVO_CACHE_KEY, ctx, CACHE_TTL_MS);
    return ctx;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      mesTrabalho: null,
      fechados: new Map(),
      pgmMeses: [],
      mesesDisponiveis: [],
      erro: `Falha ao ler ARQUIVO/TESTE: ${msg}`,
    };
  }
}

export function resolveMesSource(
  ctx: ArquivoContext,
  rawMes: string,
): ResolvedMesSource {
  let mes = normalizeMesParam(rawMes);
  if (mes === "ATUAL") {
    mes = ctx.mesTrabalho || currentCalMes();
  }
  const entry = ctx.fechados.get(mes) || null;
  if (entry) {
    return {
      kind: "fechado",
      mes,
      spreadsheetId: entry.id,
      fechado: entry,
    };
  }
  return {
    kind: "trabalho",
    mes,
    spreadsheetId: SPREADSHEET_D1_ID,
    fechado: null,
  };
}

export function currentCalMes(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function humanizeFechadoError(
  error: unknown,
  entry: ArquivoEntry,
  authEmail: string,
): string {
  const msg = error instanceof Error ? error.message : String(error || "");
  const lower = msg.toLowerCase();
  const label = entry.nome || `${entry.mes} (${entry.id.slice(0, 8)}…)`;
  if (
    lower.includes("permission") ||
    lower.includes("forbidden") ||
    lower.includes("403")
  ) {
    return `sem dados: sem permissão na planilha FECHADO ${label}. Compartilhe como Leitor com ${authEmail}.`;
  }
  if (lower.includes("not found") || lower.includes("404")) {
    return `sem dados: planilha FECHADO ${label} não encontrada (404).`;
  }
  return `sem dados: falha ao abrir FECHADO ${label} — ${msg}`;
}
