import {
  getArquivoContext,
  humanizeFechadoError,
  resolveMesSource,
} from "./arquivo-sync";
import {
  emptyFinancePayload,
  filterFaturamentoPorMes,
  historicoToAPagarParse,
  parseAPagar,
  parseFaturamento,
  parseHistoricoRecolhas,
  type FinanceAtividade,
  type FinancePayload,
  type FinanceSegmento,
  type FinanceSubtotal,
  type FinanceTechOk,
} from "./finance-parse";
import { buildFinanceOpex } from "./finance-opex";
import {
  listMesesBase,
  mergeBaseAndPromptIat,
  resolveMesRange,
  type IatReg,
} from "./iat-base-engine";
import { parseEquipe } from "./iat-parse";
import {
  menorPrecoDesconexao,
  parseLpuDesconexao,
  parseLpuIat,
  parseLpuTelemont1,
  precoDesconexaoPorServico,
  priceIatOsList,
  semRetornoCredenciada,
  type LpuItem,
} from "./lpu-parse";
import { mergeNeutraSheetRows } from "./neutra-merge";
import {
  isInstMud,
  isRetirada,
  listMesesNeutra,
  parseBaseNeutraRegs,
  parseEquipeNeutra,
  PRECO_COM_DROP,
  PRECO_MESH,
  PRECO_RETIRADA,
  PRECO_SEM_DROP,
  type NeutraReg,
} from "./neutra-engine";
import {
  findRespostasHeaderIndex,
  isMesOrTotal,
  rowMatchesMes,
  rowMonthKey,
} from "./painel-parse";
import { normalizeMesParam, unionMeses } from "./periodo";
import { syncPgm } from "./pgm-sync";
import { mapRespostasHeader, normalizeServico } from "./servico";
import { sheetsAuthOrNull } from "./sheets-client";
import {
  PJ_RATE_ATIVIDADE,
  SPREADSHEET_D1_ID,
  SPREADSHEET_ID,
  SPREADSHEET_LPU_ID,
  SPREADSHEET_NEUTRA_ID,
} from "./types";

/** Títulos reais das abas no Sheets (API). Nunca exibir na UI — só T.ESTRATÉGICO / LPU · Desconexão / LPU · IAT / LPU · Neutra / Faturar. */
const SHEET_FATURAR = "'FATURAR CLARO'!A1:E40";
const SHEET_LPU_DES = "'CLARO DESCONEXÃO'!A1:E40";
const SHEET_LPU_IAT = "'CLARO IAT'!A1:G220";
const SHEET_LPU_NEUTRA = "'TELEMONT 1'!A1:F40";

function fold(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function pad(n: number): string {
  return (n < 10 ? "0" : "") + n;
}

function subtotalOf(lines: FinanceAtividade[], aPagar: number | null): FinanceSubtotal {
  return {
    servicos: lines.reduce((s, l) => s + l.quantidade, 0),
    valor_faturar: lines.reduce(
      (s, l) => s + (l.sem_preco || l.valor == null ? 0 : l.valor),
      0,
    ),
    sem_preco: lines.filter((l) => l.sem_preco).reduce((s, l) => s + l.quantidade, 0),
    a_pagar: aPagar,
  };
}

function normalizeSegmento(raw: string): FinanceSegmento {
  const u = raw.trim().toLowerCase();
  if (u === "desconexao" || u === "desconexão") return "desconexao";
  if (u === "iat") return "iat";
  if (u === "neutra") return "neutra";
  return "todos";
}

function serialNorm(raw: unknown): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .trim();
}

function rowSortKey(map: ReturnType<typeof mapRespostasHeader>, row: unknown[]): string {
  const data = map.data >= 0 ? String(row[map.data] ?? "") : "";
  const ts = map.ts >= 0 ? String(row[map.ts] ?? "") : "";
  return `${data}|${ts}`;
}

/** Contagem Desconexão por tipo de serviço (Respostas) × preço LPU/VALORES. */
function buildDesconexaoAtividades(
  respostas: unknown[][],
  mes: string,
  lpu: LpuItem[],
): { lines: FinanceAtividade[]; avisos: string[] } {
  const avisos: string[] = [];
  const headerIdx = findRespostasHeaderIndex(respostas);
  if (headerIdx < 0) return { lines: [], avisos: ["Respostas sem cabeçalho."] };
  const map = mapRespostasHeader(respostas[headerIdx] || []);
  const menor = menorPrecoDesconexao(lpu);

  type Cand = {
    i: number;
    serial: string;
    servico: string;
    mk: { y: number; m: number } | null;
    sort: string;
  };
  const cands: Cand[] = [];
  let smartCard = 0;

  for (let i = headerIdx + 1; i < respostas.length; i++) {
    const row = respostas[i] || [];
    const serial = map.serial >= 0 ? serialNorm(row[map.serial]) : "";
    if (!serial) continue;
    const mk = rowMonthKey(map, row);
    if (!rowMatchesMes(mk, mes)) continue;
    // TOTAL Desconexão financeiro: desde ago/2026 (oficial)
    if (mes.trim().toUpperCase() === "TOTAL") {
      if (!mk || mk.y < 2026 || (mk.y === 2026 && mk.m < 8)) continue;
    }
    const servico = String(row[map.servico] ?? "").trim();
    if (fold(servico).includes("SMART")) {
      smartCard += 1;
      continue;
    }
    cands.push({
      i,
      serial,
      servico,
      mk,
      sort: rowSortKey(map, row),
    });
  }

  // Dedup a partir de 01/09/2026: mesmo serial + mesmo serviço → vale o último.
  cands.sort((a, b) =>
    a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.i - b.i,
  );
  const kept: Cand[] = [];
  const lastByKey = new Map<string, number>();
  let dropped = 0;
  for (const c of cands) {
    const afterSep =
      c.mk &&
      (c.mk.y > 2026 || (c.mk.y === 2026 && c.mk.m >= 9));
    if (afterSep) {
      const k = `${c.serial}|${fold(c.servico)}`;
      const prev = lastByKey.get(k);
      if (prev != null) {
        kept[prev] = c;
        dropped += 1;
        continue;
      }
      lastByKey.set(k, kept.length);
      kept.push(c);
    } else {
      kept.push(c);
    }
  }

  const buckets = new Map<
    string,
    { codigo: string; descricao: string; qtd: number; preco: number | null; sem: boolean }
  >();
  let desconhecido = 0;
  for (const c of kept) {
    const norm = normalizeServico(c.servico);
    const priced = precoDesconexaoPorServico(c.servico || norm, lpu, menor);
    if (norm === "OUTROS") desconhecido += 1;
    const key = `${priced.codigo}|${priced.descricao}|${priced.preco ?? "x"}`;
    const cur = buckets.get(key) || {
      codigo: priced.codigo,
      descricao: priced.descricao,
      qtd: 0,
      preco: priced.preco,
      sem: priced.sem_preco,
    };
    cur.qtd += 1;
    buckets.set(key, cur);
  }

  if (smartCard) {
    avisos.push(
      `Desconexão: ${smartCard} linha(s) SMART CARD ignoradas (nunca faturam/pagam).`,
    );
  }
  if (dropped) {
    avisos.push(
      `Desconexão: ${dropped} serial(is) duplicado(s) desconsiderado(s) (mesmo serviço · mantido o último ≥01/09).`,
    );
  }
  if (desconhecido) {
    avisos.push(
      `Desconexão: ${desconhecido} serviço(s) fora do mapa VALORES → preço padrão retirada LPU.`,
    );
  }

  const lines: FinanceAtividade[] = [...buckets.values()]
    .map((b) => ({
      segmento: "desconexao" as const,
      codigo: b.codigo,
      descricao: b.descricao,
      quantidade: b.qtd,
      preco_unitario: b.preco,
      valor: b.sem || b.preco == null ? null : Math.round(b.qtd * b.preco * 100) / 100,
      sem_preco: b.sem,
      origem_lpu: "LPU · Desconexão (+ regras VALORES)",
    }))
    .sort((a, b) => b.quantidade - a.quantidade);

  return { lines, avisos };
}

function soDesconexaoEquipe(setor: string): boolean {
  const s = fold(setor);
  return s.includes("DESCONEX") && !s.includes("IAT");
}

/** IAT: OS executadas em contratos produtivos (409), desde 01/10/2026. */
function buildIatAtividades(
  regs: IatReg[],
  equipeRows: unknown[][],
  mes: string,
  lpu: LpuItem[],
): {
  lines: FinanceAtividade[];
  avisos: string[];
  meses: string[];
  gabrielNota: string;
} {
  const avisos: string[] = [];
  const eqList = parseEquipe(equipeRows);
  const eqMap: Record<
    string,
    { login: string; nome: string; base: string; setor: string; tipo: string }
  > = {};
  for (const e of eqList) {
    const login = fold(e.login);
    if (!login) continue;
    eqMap[login] = { ...e, login };
  }

  const gabriel = eqList.find((e) => fold(e.nome).includes("GABRIEL"));
  const gabrielNota = gabriel
    ? `Gabriel Oliveira de Oliveira (${gabriel.login}): vínculo ${gabriel.tipo || "PJ"} · custo PJ (regra Debora 18/11).`
    : "Gabriel Oliveira de Oliveira: não encontrado na EQUIPE · regra = PJ.";

  const meses = listMesesBase(regs);
  const maxKey = regs.reduce((m, r) => (r.dt.key > m ? r.dt.key : m), "2026-10-01");
  const range = resolveMesRange(mes, maxKey);

  // Último registro válido por contrato no período
  const ultimo: Record<string, IatReg> = {};
  for (const r of regs) {
    if (r.dt.key < range.start || r.dt.key > range.end) continue;
    if (r.status !== "CONCLUIDO") continue;
    if (r.tipo.indexOf("NA BASE") === 0 || r.tipo.indexOf("REFEI") === 0) continue;
    if (!r.contrato) continue;
    const p = eqMap[r.login] || eqMap[r.quem];
    if (!p || soDesconexaoEquipe(p.setor)) continue;
    if (!r.codes.some((c) => c.code === 409)) continue;
    ultimo[r.contrato] = r;
  }

  const buckets = new Map<
    string,
    {
      codigo: string;
      descricao: string;
      qtd: number;
      preco: number | null;
      sem: boolean;
    }
  >();
  const semMotivo = new Map<string, number>();
  let semMatch = 0;
  let garbageOs = 0;

  for (const r of Object.values(ultimo)) {
    const priced = priceIatOsList(r.osRaw, r.comp, lpu);
    const rawReal = r.osRaw.filter((os) => /^\s*\d+\s*[-–—]/.test(String(os)));
    garbageOs += Math.max(0, r.osRaw.filter(Boolean).length - rawReal.length);

    if (!priced.length) {
      semMatch += 1;
      const motivo = "Sem Tipo O.S válido na BASE";
      semMotivo.set(motivo, (semMotivo.get(motivo) || 0) + 1);
      const key = "sem-os|Sem Tipo O.S|x";
      const cur = buckets.get(key) || {
        codigo: "—",
        descricao: motivo,
        qtd: 0,
        preco: null,
        sem: true,
      };
      cur.qtd += 1;
      buckets.set(key, cur);
      continue;
    }

    for (const line of semRetornoCredenciada(priced)) {
      if (line.sem_preco) {
        semMatch += 1;
        const motivo = line.motivo_sem || `TOA ${line.toaCode} sem preço`;
        semMotivo.set(motivo, (semMotivo.get(motivo) || 0) + 1);
      }
      const key = `${line.codigo}|${line.descricao}|${line.preco ?? "x"}|${line.sem_preco ? 1 : 0}`;
      const cur = buckets.get(key) || {
        codigo: line.codigo,
        descricao: line.sem_preco
          ? `${line.descricao}${line.motivo_sem ? ` · ${line.motivo_sem}` : ""}`
          : line.descricao,
        qtd: 0,
        preco: line.preco,
        sem: line.sem_preco,
      };
      cur.qtd += 1;
      buckets.set(key, cur);
    }
  }

  if (semMatch) {
    const top = [...semMotivo.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([m, n]) => `${n}× ${m}`)
      .join("; ");
    avisos.push(
      `IAT: ${semMatch} serviço(s) sem preço LPU. Motivos: ${top}.`,
    );
  }
  if (garbageOs) {
    avisos.push(
      `IAT: ${garbageOs} célula(s) Tipo O.S ignorada(s) (não no formato «código - descrição»).`,
    );
  }

  const lines: FinanceAtividade[] = [...buckets.values()]
    .map((b) => ({
      segmento: "iat" as const,
      codigo: b.codigo,
      descricao: b.descricao,
      quantidade: b.qtd,
      preco_unitario: b.preco,
      valor:
        b.sem || b.preco == null
          ? null
          : Math.round(b.qtd * b.preco * 100) / 100,
      sem_preco: b.sem,
      origem_lpu:
        "LPU · IAT (TOA→LPU · 1ª tarefa deslocamento · casa/apto no complemento)",
    }))
    .sort((a, b) => b.quantidade - a.quantidade);

  return { lines, avisos, meses, gabrielNota };
}

/** Neutra: INST/MUD com/sem drop; Mesh; Retirada; demais → sem preço. */
function buildNeutraAtividades(
  regs: NeutraReg[],
  mes: string,
  prices: {
    comDrop: number | null;
    semDrop: number | null;
    mesh: number | null;
    retirada: number | null;
  },
): {
  lines: FinanceAtividade[];
  avisos: string[];
  meses: string[];
  okTecnicos: FinanceTechOk[];
} {
  const avisos: string[] = [];
  const meses = listMesesNeutra(regs);
  const maxKey = regs.reduce((m, r) => (r.dt.key > m ? r.dt.key : m), "");
  let start = "2000-01-01";
  let end = maxKey || "2099-12-31";
  const rawMes = mes.trim();
  if (rawMes.toUpperCase() !== "TOTAL") {
    // Ano YYYY (seletor #15) ou mês YYYY-MM — HIST alimenta SET/OUT.
    if (/^\d{4}$/.test(rawMes)) {
      const y = Number(rawMes);
      start = `${y}-01-01`;
      end = `${y}-12-31`;
    } else {
      const [ys, ms] = rawMes.split("-");
      const y = Number(ys);
      const m = Number(ms);
      start = `${y}-${pad(m)}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      end = `${y}-${pad(m)}-${pad(lastDay)}`;
    }
    if (maxKey && end > maxKey) end = maxKey;
  }

  const filtered = regs.filter(
    (r) =>
      r.estado === "produtiva" && r.dt.key >= start && r.dt.key <= end,
  );

  const comP = prices.comDrop ?? PRECO_COM_DROP;
  const semP = prices.semDrop ?? PRECO_SEM_DROP;
  const meshP = prices.mesh ?? PRECO_MESH;
  const retP = prices.retirada ?? PRECO_RETIRADA;

  type Bucket = {
    codigo: string;
    descricao: string;
    qtd: number;
    preco: number | null;
    sem: boolean;
  };
  const buckets = new Map<string, Bucket>();
  const bump = (
    codigo: string,
    descricao: string,
    preco: number | null,
    sem: boolean,
    n = 1,
  ) => {
    const key = `${codigo}|${descricao}|${preco ?? "x"}|${sem ? 1 : 0}`;
    const cur = buckets.get(key) || { codigo, descricao, qtd: 0, preco, sem };
    cur.qtd += n;
    buckets.set(key, cur);
  };

  let meshEquipTotal = 0;
  let meshLinhas = 0;
  let semPreco = 0;
  const perTech = new Map<
    string,
    { nome: string; tt: string; area: string; qtd: number; valor: number }
  >();

  for (const r of filtered) {
    let valorLinha = 0;
    let okPriced = false;
    if (isInstMud(r.macro)) {
      const preco = r.drop ? comP : semP;
      const desc = r.drop
        ? "INSTALAÇÃO / MUDANÇA COM REAPROVEITAMENTO DE DROP"
        : "INSTALAÇÃO / MUDANÇA SEM REAPROVEITAMENTO DE DROP";
      const codigo = r.drop ? "INST-MUD-COM-DROP" : "INST-MUD-SEM-DROP";
      bump(codigo, desc, preco, preco == null);
      if (preco == null) semPreco += 1;
      else {
        valorLinha += preco;
        okPriced = true;
      }
    } else if (isRetirada(r.macro)) {
      bump("RETIRADA", "RETIRADA", retP, retP == null);
      if (retP == null) semPreco += 1;
      else {
        valorLinha += retP;
        okPriced = true;
      }
    } else {
      bump(
        r.macro || "—",
        `Macro ${r.macro || "—"} (sem preço LPU Neutra)`,
        null,
        true,
      );
      semPreco += 1;
    }

    if (r.meshEquip > 0) {
      meshLinhas += 1;
      meshEquipTotal += r.meshEquip;
      bump(
        "MESH",
        "INSTALAÇÃO REDE MESH (por equipamento)",
        meshP,
        meshP == null,
        r.meshEquip,
      );
      if (meshP == null) semPreco += r.meshEquip;
      else {
        valorLinha += r.meshEquip * meshP;
        okPriced = true;
      }
    }

    if (okPriced) {
      const cur = perTech.get(r.tt) || {
        nome: r.nome,
        tt: r.tt,
        area: r.area,
        qtd: 0,
        valor: 0,
      };
      cur.qtd += 1;
      cur.valor = Math.round((cur.valor + valorLinha) * 100) / 100;
      perTech.set(r.tt, cur);
    }
  }

  if (meshEquipTotal === 0) {
    avisos.push(
      "Neutra: mesh ainda não disponível na base → 0 equipamentos mesh.",
    );
  } else {
    avisos.push(
      `Neutra: mesh ${meshEquipTotal} equip. em ${meshLinhas} SA(s) · R$ ${(meshP ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}/equip.`,
    );
  }
  if (semPreco) {
    avisos.push(
      `Neutra: ${semPreco} serviço(s) sem preço LPU (exibidos como «sem preço»).`,
    );
  }
  avisos.push(
    "Neutra: pagamento a técnico NÃO INFORMADO — só faturamento LPU TELEMONT 1.",
  );

  const lines: FinanceAtividade[] = [...buckets.values()]
    .map((b) => ({
      segmento: "neutra" as const,
      codigo: b.codigo,
      descricao: b.descricao,
      quantidade: b.qtd,
      preco_unitario: b.preco,
      valor:
        b.sem || b.preco == null
          ? null
          : Math.round(b.qtd * b.preco * 100) / 100,
      sem_preco: b.sem,
      origem_lpu: "LPU · Neutra (TELEMONT 1)",
    }))
    .sort((a, b) => b.quantidade - a.quantidade);

  const okTecnicos: FinanceTechOk[] = [...perTech.values()]
    .map((t) => ({
      segmento: "neutra" as const,
      nome: t.nome,
      tt: t.tt,
      area: t.area,
      servicos_ok: t.qtd,
      valor: t.valor,
    }))
    .sort((a, b) => b.valor - a.valor);

  return { lines, avisos, meses, okTecnicos };
}

/** Meses disponíveis = Desconexão (FATURAR AGO+) ∪ IAT (BASE ≥ 01/10) ∪ Neutra. */
function mergeMeses(
  fatMeses: { mes: string }[],
  iatMeses: string[],
  neutraMeses: string[] = [],
): string[] {
  const set = new Set<string>([...iatMeses, ...neutraMeses]);
  const names: Record<string, number> = {
    janeiro: 1,
    fevereiro: 2,
    marco: 3,
    março: 3,
    abril: 4,
    maio: 5,
    junho: 6,
    julho: 7,
    agosto: 8,
    setembro: 9,
    outubro: 10,
    novembro: 11,
    dezembro: 12,
  };
  for (const row of fatMeses) {
    const u = row.mes.toLowerCase();
    const ys = u.match(/20\d{2}/);
    if (!ys) continue;
    let m = 0;
    for (const [k, v] of Object.entries(names)) {
      if (u.includes(k)) {
        m = v;
        break;
      }
    }
    if (!m) continue;
    // Desconexão oficial desde ago/2026 no financeiro
    const ym = `${ys[0]}-${pad(m)}`;
    if (ym >= "2026-08") set.add(ym);
  }
  return [...set].sort();
}

export async function syncFinanceiro(opts?: {
  mes?: string;
  segmento?: string;
  refresh?: boolean;
}): Promise<FinancePayload> {
  const rawMes = normalizeMesParam(opts?.mes?.trim() || "TOTAL");
  const segmento = normalizeSegmento(opts?.segmento || "todos");
  const refresh = Boolean(opts?.refresh);
  if (rawMes !== "ATUAL" && !isMesOrTotal(rawMes) && rawMes.toUpperCase() !== "TOTAL") {
    return emptyFinancePayload(rawMes, segmento, "Mês inválido. Use YYYY-MM, YYYYMM ou TOTAL.");
  }

  const auth = sheetsAuthOrNull();
  if (!auth.ok) {
    return emptyFinancePayload(
      rawMes,
      segmento,
      auth.reason || "Credencial Sheets indisponível.",
    );
  }

  const ctx = await getArquivoContext(auth.sheets, refresh);
  const source = resolveMesSource(ctx, rawMes);
  const mes = source.mes;
  const iatTargetId =
    source.kind === "fechado" ? source.spreadsheetId : SPREADSHEET_D1_ID;
  const neutraTargetId =
    source.kind === "fechado" ? source.spreadsheetId : SPREADSHEET_NEUTRA_ID;

  try {
    const [desRes, d1Res, neutraRes, lpuRes, pgmIat, pgmNeutra] = await Promise.all([
      auth.sheets.spreadsheets.values.batchGet({
        spreadsheetId: SPREADSHEET_ID,
        ranges: [
          "'PAINEL RECOLHAS'!A1:H80",
          SHEET_FATURAR,
          "'Respostas ao formulário 1'!A1:S",
          // Fonte canônica Fin Desconexão (espelho; desde 01/09/2026)
          "'HISTÓRICO RECOLHAS'!A1:I120",
        ],
        valueRenderOption: "FORMATTED_VALUE",
      }),
      auth.sheets.spreadsheets.values.batchGet({
        spreadsheetId: iatTargetId,
        ranges: ["'BASE IAT'!A1:EB", "'PROMPT IAT'!A1:EB", "EQUIPE!A1:F40"],
        valueRenderOption: "FORMATTED_VALUE",
      }),
      neutraTargetId
        ? auth.sheets.spreadsheets.values.batchGet({
            spreadsheetId: neutraTargetId,
            ranges: [
              "'BASE NEUTRA'!A1:Z",
              "'PROMPT NEUTRA'!A1:Z",
              "'EQUIPE NEUTRA'!A1:H80",
            ],
            valueRenderOption: "FORMATTED_VALUE",
          })
        : Promise.resolve({
            data: { valueRanges: [] as { values?: unknown[][] }[] },
          }),
      auth.sheets.spreadsheets.values.batchGet({
        spreadsheetId: SPREADSHEET_LPU_ID,
        ranges: [SHEET_LPU_DES, SHEET_LPU_IAT, SHEET_LPU_NEUTRA],
        valueRenderOption: "FORMATTED_VALUE",
      }),
      segmento === "iat" || segmento === "todos"
        ? syncPgm("iat", mes, refresh)
        : Promise.resolve(null),
      segmento === "neutra" || segmento === "todos"
        ? syncPgm("neutra", mes, refresh)
        : Promise.resolve(null),
    ]);

    const desRanges = desRes.data.valueRanges || [];
    const recolhas = desRanges[0]?.values || [];
    const faturar = desRanges[1]?.values || [];
    const respostas = desRanges[2]?.values || [];
    const historicoRows = desRanges[3]?.values || [];

    const d1Ranges = d1Res.data.valueRanges || [];
    const baseRows = d1Ranges[0]?.values || [];
    const promptRows = d1Ranges[1]?.values || [];
    const eqRows = d1Ranges[2]?.values || [];

    const neutraRanges = neutraRes.data.valueRanges || [];
    const neutraBaseRaw = neutraRanges[0]?.values || [];
    const neutraPromptRaw = neutraRanges[1]?.values || [];
    const neutraEq = neutraRanges[2]?.values || [];

    let neutraHistRaw: unknown[][] = [];
    if (neutraTargetId) {
      try {
        const histRes = await auth.sheets.spreadsheets.values.get({
          spreadsheetId: neutraTargetId,
          range: "'BASE NEUTRA HIST'!A1:Z",
          valueRenderOption: "FORMATTED_VALUE",
        });
        neutraHistRaw = histRes.data.values || [];
      } catch {
        neutraHistRaw = [];
      }
    }

    const lpuRanges = lpuRes.data.valueRanges || [];
    const lpuDes = parseLpuDesconexao(lpuRanges[0]?.values || []);
    const lpuIat = parseLpuIat(lpuRanges[1]?.values || []);
    const lpuNeutra = parseLpuTelemont1(lpuRanges[2]?.values || []);

    const hist = parseHistoricoRecolhas(historicoRows);
    // Canônico: HISTÓRICO RECOLHAS. Fallback PAINEL RECOLHAS só se a aba vier vazia.
    const pagar =
      hist.meses.length > 0
        ? historicoToAPagarParse(hist, mes)
        : parseAPagar(recolhas);
    /** Só nomes na UI — sem matrícula/TT. */
    const nomeSo = (raw: string): string => {
      const s = String(raw || "")
        .replace(/\bZ\d{5,}\b/gi, "")
        .replace(/\bSMA\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!s) return "TCI";
      return s
        .toLowerCase()
        .replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    };
    const mapNome = <T extends { tecnico: string }>(rows: T[]): T[] =>
      rows.map((r) => ({ ...r, tecnico: nomeSo(r.tecnico) }));
    const fat = parseFaturamento(faturar);
    const fatFiltrado = filterFaturamentoPorMes(fat.meses, mes);

    const des = buildDesconexaoAtividades(respostas, mes, lpuDes);
    const { regs, promptDays } = mergeBaseAndPromptIat(baseRows, promptRows);
    const iat = buildIatAtividades(regs, eqRows, mes, lpuIat.items);

    const neutraEquipe = parseEquipeNeutra(neutraEq);
    const neutraMerged = mergeNeutraSheetRows({
      hist: neutraHistRaw,
      base: neutraBaseRaw,
      prompt: neutraPromptRaw,
    });
    const { regs: neutraRegs, avisos: neutraParseAvisos } = SPREADSHEET_NEUTRA_ID
      ? parseBaseNeutraRegs(neutraMerged.rows, neutraEquipe)
      : {
          regs: [] as NeutraReg[],
          avisos: [
            "Neutra: GOOGLE_SHEETS_NEUTRA_ID / GOOGLE_SHEETS_D1_ID não configurado (sem id fixo no código).",
          ],
        };
    if (SPREADSHEET_NEUTRA_ID) {
      neutraParseAvisos.unshift(
        `Neutra Fin: ${neutraMerged.fontes.join(" → ") || "—"} · dedupe SA 1ª ocorrência (PROMPT > HIST > BASE).`,
      );
      if (!neutraMerged.histPresente) {
        neutraParseAvisos.push(
          "Neutra: BASE NEUTRA HIST ausente — SET/OUT podem ficar zerados se só BASE (nov) estiver disponível.",
        );
      }
    }
    const neutra = buildNeutraAtividades(neutraRegs, mes, {
      comDrop: lpuNeutra.comDrop,
      semDrop: lpuNeutra.semDrop,
      mesh: lpuNeutra.mesh,
      retirada: lpuNeutra.retirada,
    });

    const showDes = segmento === "desconexao" || segmento === "todos";
    const showIat = segmento === "iat" || segmento === "todos";
    const showNeutra = segmento === "neutra" || segmento === "todos";
    const atividades = [
      ...(showDes ? des.lines : []),
      ...(showIat ? iat.lines : []),
      ...(showNeutra ? neutra.lines : []),
    ];

    const subDes = subtotalOf(des.lines, pagar.total);
    const subIat = subtotalOf(iat.lines, null);
    const subNeutra = subtotalOf(neutra.lines, null);
    const subGeral = subtotalOf(
      [
        ...(showDes ? des.lines : []),
        ...(showIat ? iat.lines : []),
        ...(showNeutra ? neutra.lines : []),
      ],
      showDes ? pagar.total : null,
    );

    const fatCheck = filterFaturamentoPorMes(fat.meses, mes);
    const fatSum =
      mes.toUpperCase() === "TOTAL"
        ? fat.agoMais.valor
        : fatCheck.reduce((s, m) => s + m.faturamento, 0);
    const fatQty =
      mes.toUpperCase() === "TOTAL"
        ? fat.agoMais.recolhas
        : fatCheck.reduce((s, m) => s + m.recolhas, 0);
    const fatAviso =
      showDes && fatQty > 0
        ? `Conferência Faturar (${mes}): ${fatQty} recolhas · ${fatSum.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} · LPU Respostas: ${subDes.servicos} · ${subDes.valor_faturar.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`
        : "";

    const histAviso = hist.meses.length
      ? `Desconexão recolhas: espelho HISTÓRICO RECOLHAS (${hist.titulo || "aba"}).`
      : "Desconexão recolhas: HISTÓRICO RECOLHAS vazio/ausente — fallback PAINEL RECOLHAS.";
    const duvidas = [
      ...des.avisos,
      ...iat.avisos,
      ...(showNeutra ? neutraParseAvisos : []),
      ...(showNeutra ? neutra.avisos : []),
      ...(fatAviso ? [fatAviso] : []),
      ...(showDes ? [histAviso] : []),
      ...(promptDays.length
        ? [
            `IAT: PROMPT usado nos dias ausentes na BASE (${promptDays
              .map((k) => `${k.slice(8, 10)}/${k.slice(5, 7)}`)
              .join(", ")}).`,
          ]
        : []),
      iat.gabrielNota,
    ];

    const histMesesYm = hist.meses.map((h) => h.mes_ym);
    const meses_disponiveis = unionMeses(
      ctx.mesesDisponiveis,
      mergeMeses(
        fat.meses,
        [...iat.meses, ...histMesesYm],
        neutra.meses,
      ),
      pgmIat?.meses_disponiveis || [],
      pgmNeutra?.meses_disponiveis || [],
    );

    const conferencia_avisos: string[] = [];
    for (const pgm of [pgmIat, pgmNeutra]) {
      if (!pgm) continue;
      if (pgm.conferencia.status === "conferir") {
        conferencia_avisos.push(
          `${pgm.tema.toUpperCase()}: ${pgm.conferencia.mensagem}`,
        );
        for (const d of pgm.conferencia.divergencias) {
          conferencia_avisos.push(`${pgm.tema.toUpperCase()} · ${d}`);
        }
      }
    }

    const receitaSeg =
      segmento === "desconexao"
        ? subDes.valor_faturar
        : segmento === "iat"
          ? subIat.valor_faturar
          : segmento === "neutra"
            ? subNeutra.valor_faturar
            : subGeral.valor_faturar;
    const semPrecoSeg =
      segmento === "desconexao"
        ? subDes.sem_preco
        : segmento === "iat"
          ? subIat.sem_preco
          : segmento === "neutra"
            ? subNeutra.sem_preco
            : subGeral.sem_preco;

    const neutraEquipeByTt = new Map<
      string,
      { nome: string; tipo: string }
    >();
    for (const e of neutraEquipe) {
      if (e.tt) neutraEquipeByTt.set(e.tt, { nome: e.nome, tipo: e.tipo });
    }
    const eqList = parseEquipe(eqRows);
    const opexPack = buildFinanceOpex({
      segmento,
      mes,
      receita: receitaSeg,
      semPreco: semPrecoSeg,
      aPagar: pagar,
      iatRegs: regs,
      iatEquipe: eqList,
      neutraRegs,
      neutraEquipeByTt,
    });

    const foldSt = (s: string) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase();
    const isFechadoPago = (l: { status: string }) => {
      const st = foldSt(l.status);
      return (
        st === "PAGO" ||
        st.includes("PAGO TUDO") ||
        st.includes("PARCIAL")
      );
    };
    // Pendente = só status em aberto / fatia não paga (não misturar Q2 já PAGO).
    const pendentesAberto = mapNome(pagar.em_atraso);
    const fechadosAberto = mapNome(
      hist.meses.length
        ? [...pagar.fechamento, ...pagar.vigente].filter(isFechadoPago)
        : pagar.fechamento,
    );
    const aPagarEspelho = mapNome(
      pagar.linhas.length ? pagar.linhas : pagar.em_atraso,
    );

    return {
      atualizado_em: new Date().toISOString(),
      fonte: "sheets",
      status: "ok",
      mensagem: `Financeiro · ${segmento} · ${mes} (${source.kind === "fechado" ? "FECHADO" : "TESTE ao vivo"})`,
      mes,
      segmento,
      meses_disponiveis,
      mes_trabalho: ctx.mesTrabalho,
      fonte_planilha: source.kind,
      fechado_link: source.fechado?.link || null,
      fechado_nome: source.fechado?.nome || null,
      pgm_iat: pgmIat,
      pgm_neutra: pgmNeutra,
      conferencia_avisos,
      setores: [
        { id: "desconexao", label: "DESCONEXÃO" },
        { id: "iat", label: "IAT" },
        { id: "neutra", label: "NEUTRA" },
        { id: "todos", label: "TODOS" },
      ],
      lpu_origem: {
        desconexao: "LPU · Desconexão (preço bruto c/ impostos)",
        iat: `LPU · IAT${
          lpuIat.valorHora != null
            ? ` · VALOR HS R$ ${lpuIat.valorHora.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
            : ""
        }`,
        neutra: "LPU · Neutra (TELEMONT 1 · INST/MUD 150/170 · Mesh 49,80 · Retirada 96,23)",
        valor_hora_iat: lpuIat.valorHora,
      },
      atividades,
      subtotais: {
        desconexao: subDes,
        iat: subIat,
        neutra: subNeutra,
        geral: subGeral,
      },
      ok_tci_tecnicos: showNeutra ? neutra.okTecnicos : [],
      quinzena_titulo: pagar.titulo,
      a_pagar: showDes ? aPagarEspelho : [],
      total_a_pagar: showDes ? pagar.total : 0,
      a_pagar_iat_nota:
        `IAT: pagamento PJ R$${PJ_RATE_ATIVIDADE}/OS produtiva (baixa 409) · improdutiva sem pagamento · CLT salário provisório (prévia OPEX).`,
      recolhas_aberto: showDes
        ? {
            titulo: hist.meses.length
              ? `HISTÓRICO RECOLHAS · ${mes === "TOTAL" ? "desde 01/09" : mes}`
              : pagar.quinzena === 2
                ? "2ª quinzena · em aberto pós-corte"
                : "Recolhas a pagar (em aberto)",
            pendentes: pendentesAberto,
            fechados: fechadosAberto,
          }
        : null,
      faturamento_meses: fatFiltrado.length ? fatFiltrado : fat.meses,
      faturamento_ago_mais: fat.agoMais,
      pagamento_quinzenas: opexPack.quinzenas,
      visao_mensal: opexPack.mensal,
      opex: opexPack.opex,
      duvidas: [...conferencia_avisos, ...duvidas],
      gabriel_nota: iat.gabrielNota,
    };
  } catch (error) {
    if (source.kind === "fechado" && source.fechado) {
      return {
        ...emptyFinancePayload(
          mes,
          segmento,
          humanizeFechadoError(error, source.fechado, auth.email),
        ),
        meses_disponiveis: ctx.mesesDisponiveis,
        mes_trabalho: ctx.mesTrabalho,
        fonte_planilha: "fechado",
        fechado_link: source.fechado.link || null,
        fechado_nome: source.fechado.nome || null,
      };
    }
    const msg = error instanceof Error ? error.message : String(error);
    return {
      ...emptyFinancePayload(
        mes,
        segmento,
        `Falha ao ler financeiro/LPU/IAT/Neutra: ${msg}`,
      ),
      meses_disponiveis: ctx.mesesDisponiveis,
      mes_trabalho: ctx.mesTrabalho,
    };
  }
}
