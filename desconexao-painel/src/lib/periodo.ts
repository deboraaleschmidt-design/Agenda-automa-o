/** Período de visão: TOTAL | YYYY | YYYY-MM */

export const MES_SHORT = [
  "",
  "JAN",
  "FEV",
  "MAR",
  "ABR",
  "MAI",
  "JUN",
  "JUL",
  "AGO",
  "SET",
  "OUT",
  "NOV",
  "DEZ",
] as const;

export const MES_NAMES_PT = [
  "",
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

export const WEEKDAYS_PT = [
  "DOM",
  "SEG",
  "TER",
  "QUA",
  "QUI",
  "SEX",
  "SÁB",
] as const;

/** Anos sempre oferecidos (atual + próximo); extras vêm dos dados. */
export const ANOS_BASE = ["2026", "2027"] as const;

export function pad2(n: number): string {
  return (n < 10 ? "0" : "") + n;
}

/** Normaliza `?mes=202611` ou `?mes=2026-11` → `2026-11`; preserva TOTAL/YYYY. */
export function normalizeMesParam(raw: string): string {
  const t = raw.trim();
  if (!t) return "TOTAL";
  if (t.toUpperCase() === "TOTAL") return "TOTAL";
  if (t.toUpperCase() === "ATUAL") return "ATUAL";
  const compact = /^(\d{4})(\d{2})$/.exec(t);
  if (compact) {
    const m = Number(compact[2]);
    if (m >= 1 && m <= 12) return `${compact[1]}-${compact[2]}`;
  }
  const br = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (br) {
    const m = Number(br[1]);
    if (m >= 1 && m <= 12) return `${br[2]}-${pad2(m)}`;
  }
  return t;
}

export function isTotal(periodo: string): boolean {
  return periodo.trim().toUpperCase() === "TOTAL";
}

export function isAnoOnly(periodo: string): boolean {
  return /^\d{4}$/.test(periodo.trim());
}

export function isMesYm(periodo: string): boolean {
  const n = normalizeMesParam(periodo);
  return /^\d{4}-\d{2}$/.test(n) && Number(n.slice(5, 7)) >= 1 && Number(n.slice(5, 7)) <= 12;
}

export function parsePeriodo(periodo: string): {
  kind: "total" | "ano" | "mes";
  ano: string | null;
  mesNum: number | null;
} {
  const p = normalizeMesParam(periodo);
  if (isTotal(p)) return { kind: "total", ano: null, mesNum: null };
  if (isAnoOnly(p)) return { kind: "ano", ano: p, mesNum: null };
  if (isMesYm(p)) {
    const [y, m] = p.split("-");
    return { kind: "mes", ano: y, mesNum: Number(m) };
  }
  return { kind: "total", ano: null, mesNum: null };
}

export function daysInMonth(year: number, month: number): number {
  if (!(year > 1900 && month >= 1 && month <= 12)) return 31;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthDaysWithWeekday(
  year: number,
  month: number,
): Array<{ dia: number; weekday: string; key: string }> {
  const last = daysInMonth(year, month);
  const out: Array<{ dia: number; weekday: string; key: string }> = [];
  for (let d = 1; d <= last; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    out.push({
      dia: d,
      weekday: WEEKDAYS_PT[dt.getUTCDay()],
      key: `${year}-${pad2(month)}-${pad2(d)}`,
    });
  }
  return out;
}

export function unionMeses(...lists: Array<Iterable<string>>): string[] {
  const set = new Set<string>();
  for (const list of lists) {
    for (const item of list) {
      const n = normalizeMesParam(String(item || ""));
      if (/^\d{4}-\d{2}$/.test(n)) {
        const m = Number(n.slice(5, 7));
        if (m >= 1 && m <= 12) set.add(n);
      }
    }
  }
  return [...set].sort();
}

export function buildPeriodo(ano: string, mesNum: number | "TOTAL"): string {
  if (ano === "TOTAL" || isTotal(ano)) return "TOTAL";
  if (mesNum === "TOTAL") return ano;
  return `${ano}-${pad2(mesNum)}`;
}

export function anosFromMeses(
  mesesDisponiveis: string[],
  extras: string[] = [...ANOS_BASE],
): string[] {
  const set = new Set<string>(extras);
  for (const raw of mesesDisponiveis) {
    const ym = normalizeMesParam(raw);
    if (isMesYm(ym)) set.add(ym.slice(0, 4));
    else if (isAnoOnly(ym)) set.add(ym);
  }
  return [...set].sort();
}

/** Meses 1–12 disponíveis para o ano (a partir de YYYY-MM). */
export function mesesNoAno(
  mesesDisponiveis: string[],
  ano: string,
): number[] {
  if (ano === "TOTAL" || isTotal(ano)) return [];
  const set = new Set<number>();
  for (const raw of mesesDisponiveis) {
    const ym = normalizeMesParam(raw);
    if (!isMesYm(ym)) continue;
    const [y, m] = ym.split("-");
    if (y === ano) set.add(Number(m));
  }
  return [...set].sort((a, b) => a - b);
}

export function labelPeriodo(periodo: string): string {
  const p = parsePeriodo(periodo);
  if (p.kind === "total") return "TOTAL · todos os períodos";
  if (p.kind === "ano") return `TOTAL · ${p.ano}`;
  return `${MES_NAMES_PT[p.mesNum || 0] || p.mesNum} ${p.ano}`;
}

export function mesBtnShort(mesNum: number): string {
  return MES_SHORT[mesNum] || String(mesNum);
}

/** YYYY-MM bate no período TOTAL | YYYY | YYYY-MM. */
export function ymMatchesPeriodo(ym: string, periodo: string): boolean {
  const p = normalizeMesParam(periodo);
  const y = normalizeMesParam(ym);
  if (isTotal(p)) return true;
  if (isAnoOnly(p)) return y.startsWith(`${p}-`);
  return y === p;
}

/** Data dd/mm/aa ou dd/mm/aaaa → YYYY-MM (ou null). */
export function ymFromBrDate(raw: string): string | null {
  const m = String(raw || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return null;
  let y = Number(m[3]);
  if (y < 100) y += 2000;
  const mo = Number(m[2]);
  if (!(mo >= 1 && mo <= 12 && y > 2000)) return null;
  return `${y}-${pad2(mo)}`;
}
