import { google } from "googleapis";
import {
  currentCalMes,
  getArquivoContext,
  humanizeFechadoError,
  resolveMesSource,
  type ArquivoContext,
  type ArquivoEntry,
} from "./arquivo-sync";
import { sql } from "./db";
import { buildFixturePayload } from "./fixture";
import {
  buildRankingFromGrade,
  isMesOrTotal,
  parseCidadesFromPainel,
  parseDesconexaoFechado,
  parsePainelMeta,
  parseRankingFromDesconexaoD1,
  resolveGradeForMes,
  resolveKpisForMes,
  resolveTiposForMes,
} from "./painel-parse";
import { monthDaysWithWeekday, normalizeMesParam } from "./periodo";
import {
  inspectServiceAccountJson,
  readServiceAccountJsonEnv,
  SHEETS_SA_SECRET_NAME,
} from "./sheets-creds";
import {
  EMPRESA_SEED_ID,
  NOME_PUBLICO,
  SETOR_DESCONEXAO,
  SPREADSHEET_D1_ID,
  SPREADSHEET_ID,
  type PainelPayload,
} from "./types";

type SyncResult = {
  payload: PainelPayload;
  usedFixture: boolean;
};

export async function syncPainelSnapshot(
  rawMes: string,
  refresh = false,
): Promise<SyncResult> {
  const norm = normalizeMesParam(rawMes);
  const inspected = inspectServiceAccountJson(readServiceAccountJsonEnv());
  if (!inspected.ok || !inspected.parsed) {
    const mesFallback =
      norm === "ATUAL"
        ? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`
        : norm;
    const payload = buildFixturePayload(mesFallback, inspected.reason);
    await upsertSnapshot(payload);
    return { payload, usedFixture: true };
  }

  const key = inspected.parsed.private_key.replace(/\\n/g, "\n");
  const auth = new google.auth.JWT({
    email: inspected.parsed.client_email,
    key,
    scopes: [
      "https://www.googleapis.com/auth/spreadsheets.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  });
  const sheets = google.sheets({ version: "v4", auth });
  const ctx = await getArquivoContext(sheets, refresh);
  const source = resolveMesSource(ctx, norm);
  const mes = source.mes;

  if (mes !== "TOTAL" && !isMesOrTotal(mes)) {
    const payload = buildFixturePayload(
      ctx.mesTrabalho || currentCalMes(),
      "Mês inválido. Use YYYY-MM, YYYYMM ou TOTAL.",
    );
    payload.meses_disponiveis = ctx.mesesDisponiveis;
    return { payload, usedFixture: true };
  }

  if (source.kind === "fechado" && source.fechado) {
    try {
      const payload = await readFromFechado(sheets, mes, ctx, source.fechado);
      await upsertSnapshot(payload);
      return { payload, usedFixture: false };
    } catch (error) {
      const errMsg = humanizeFechadoError(
        error,
        source.fechado,
        inspected.parsed.client_email,
      );
      const payload: PainelPayload = {
        ...buildFixturePayload(mes, errMsg),
        fonte_planilha: "fechado",
        fechado_link: source.fechado.link || null,
        fechado_nome: source.fechado.nome || null,
        meses_disponiveis: ctx.mesesDisponiveis,
        kpis: {
          recolhidos: 0,
          entregues: 0,
          em_processo: 0,
          pct_entregue: 0,
          escopo: "mes",
          fonte_mes: "none",
        },
        grade_tecnicos: {
          colunas: [],
          dias: [],
          totais: [],
          fonte_grade: "none",
        },
        ranking_tecnicos: [],
        por_cidade_mes: [],
        evolucao_mensal: [],
        por_tipo_servico: [],
        tipos_total: 0,
      };
      await upsertSnapshot(payload);
      return { payload, usedFixture: true };
    }
  }

  try {
    const payload = await readFromSheets(sheets, mes, ctx);
    await upsertSnapshot(payload);
    return { payload, usedFixture: false };
  } catch (error) {
    const payload = buildFixturePayload(
      mes,
      humanizeSheetsError(error, inspected.parsed.client_email),
    );
    payload.meses_disponiveis = ctx.mesesDisponiveis;
    await upsertSnapshot(payload);
    return { payload, usedFixture: true };
  }
}

function humanizeSheetsError(error: unknown, email: string): string {
  const msg = error instanceof Error ? error.message : String(error || "");
  const lower = msg.toLowerCase();
  if (
    lower.includes("permission") ||
    lower.includes("forbidden") ||
    lower.includes("403") ||
    lower.includes("the caller does not have permission")
  ) {
    return `Sem permissão na planilha. Compartilhe com ${email || inspectedEmailHint()} como Editor ou Leitor e tente de novo.`;
  }
  if (
    lower.includes("not found") ||
    lower.includes("404") ||
    lower.includes("unable to parse range")
  ) {
    return "Planilha ou aba não encontrada. Confira GOOGLE_SHEETS_ID e se existem as abas PAINEL, PAINEL RECOLHAS e Respostas ao formulário 1.";
  }
  if (
    lower.includes("invalid_grant") ||
    lower.includes("invalid jwt") ||
    lower.includes("private key") ||
    lower.includes("decoder") ||
    lower.includes("decrypt")
  ) {
    return `JSON da service account inválido ou chave corrompida. Em My Secrets, edite ${SHEETS_SA_SECRET_NAME} e cole de novo o arquivo .json completo.`;
  }
  if (lower.includes("sheets.googleapis.com") && lower.includes("has not been used")) {
    return "Ative a Google Sheets API no projeto n8n-integracao (APIs e serviços → Biblioteca).";
  }
  return `Não foi possível ler a planilha agora. Confira compartilhamento com a service account, Sheets API ativa e ${SHEETS_SA_SECRET_NAME} em My Secrets; aguarde 1 minuto e clique Sincronizar uma vez.`;
}

function inspectedEmailHint(): string {
  try {
    const raw = readServiceAccountJsonEnv()?.trim() || "";
    const email = (JSON.parse(raw) as { client_email?: string }).client_email;
    return email || "o e-mail …@….iam.gserviceaccount.com";
  } catch {
    return "desconexao-painel-reader@n8n-integracao-494215.iam.gserviceaccount.com";
  }
}

async function upsertSnapshot(payload: PainelPayload): Promise<void> {
  await sql(
    `INSERT INTO empresas (id, nome_interno, nome_publico, spreadsheet_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO NOTHING`,
    [EMPRESA_SEED_ID, "operacao-piloto-slice1", NOME_PUBLICO, SPREADSHEET_ID],
  );
  await sql(
    `INSERT INTO painel_snapshots
       (id, empresa_id, setor, mes, payload, fonte, atualizado_em)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (empresa_id, setor, mes) DO UPDATE SET
       payload = EXCLUDED.payload,
       fonte = EXCLUDED.fonte,
       atualizado_em = EXCLUDED.atualizado_em`,
    [
      crypto.randomUUID(),
      EMPRESA_SEED_ID,
      SETOR_DESCONEXAO,
      payload.mes,
      JSON.stringify(payload),
      payload.fonte,
      payload.atualizado_em,
    ],
  );
}

/**
 * Mês fechado: lê exclusivamente da planilha FECHADO (aba DESCONEXÃO).
 * Nunca usa a planilha oficial (1vpdyJ2z...) como histórico retroativo.
 */
async function readFromFechado(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sheets: any,
  mes: string,
  ctx: ArquivoContext,
  fechado: ArquivoEntry,
): Promise<PainelPayload> {
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: fechado.id,
    ranges: ["'DESCONEXÃO'!A1:AG60"],
    valueRenderOption: "FORMATTED_VALUE",
  });
  const desRows = res.data.valueRanges?.[0]?.values || [];
  const parsed = parseDesconexaoFechado(desRows, mes);

  return {
    empresa: { id: EMPRESA_SEED_ID, nome_publico: NOME_PUBLICO },
    setor: SETOR_DESCONEXAO,
    mes,
    atualizado_em: new Date().toISOString(),
    fonte: "sheets",
    status: "ok",
    mensagem: `${mes} · FECHADO (${fechado.nome || "Arquivo"}) · Aba DESCONEXÃO (só leitura)`,
    painel_atualizado: `${fechado.nome || "FECHADO"} · ${mes}`,
    meses_disponiveis: ctx.mesesDisponiveis,
    fonte_planilha: "fechado",
    fechado_link: fechado.link || null,
    fechado_nome: fechado.nome || null,
    kpis: {
      recolhidos: parsed.recolhidos,
      entregues: 0,
      em_processo: 0,
      pct_entregue: 0,
      escopo: "mes",
      fonte_mes: "none",
    },
    grade_tecnicos: {
      colunas: parsed.colunas,
      dias: parsed.dias,
      dias_semana: parsed.dias_semana,
      totais: parsed.totais,
      fonte_grade: parsed.dias.length > 0 ? "fechado" : "none",
    },
    ranking_tecnicos: parsed.ranking,
    por_cidade_mes: [],
    evolucao_mensal: [],
    por_tipo_servico: [],
    tipos_total: 0,
    a_pagar: [],
  };
}

async function readFromSheets(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sheets: any,
  mes: string,
  ctx: ArquivoContext,
): Promise<PainelPayload> {
  const spreadsheetId = SPREADSHEET_ID;

  // Wide PAINEL — parse by title (KPIs, grade, cidade, evolução, tipos).
  // Ranking nomes: aba DESCONEXÃO da TESTE/D-1 (TCI individual, sem “TCI” genérico).
  const [res, d1Res] = await Promise.all([
    sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: ["PAINEL!A1:AR80", "'Respostas ao formulário 1'!A1:S"],
      valueRenderOption: "UNFORMATTED_VALUE",
    }),
    SPREADSHEET_D1_ID
      ? sheets.spreadsheets.values.batchGet({
          spreadsheetId: SPREADSHEET_D1_ID,
          ranges: ["'DESCONEXÃO'!A1:AG40"],
          valueRenderOption: "FORMATTED_VALUE",
        })
      : Promise.resolve({
          data: { valueRanges: [] as { values?: unknown[][] }[] },
        }),
  ]);

  const ranges = res.data.valueRanges || [];
  const painelRows = ranges[0]?.values || [];
  const respostas = ranges[1]?.values || [];
  const d1Des = d1Res.data.valueRanges?.[0]?.values || [];

  const meta = parsePainelMeta(painelRows);
  const kpis = resolveKpisForMes(painelRows, respostas, mes);
  const grade = resolveGradeForMes(painelRows, respostas, mes);
  const cidades = parseCidadesFromPainel(painelRows);
  const tipos = resolveTiposForMes(painelRows, mes);
  const gradeRanking = buildRankingFromGrade(grade.colunas, grade.totais);
  const d1Rank = parseRankingFromDesconexaoD1(d1Des);
  const mesReq = mes.trim().toUpperCase();
  const useD1 =
    d1Rank.ranking.length > 0 &&
    (mesReq === "TOTAL" ||
      !d1Rank.mesYm ||
      mesReq === d1Rank.mesYm ||
      mes === d1Rank.mesYm);
  const ranking = useD1 ? d1Rank.ranking : gradeRanking;
  const mesLabel =
    mes.trim().toUpperCase() === "TOTAL" ? "TOTAL (período completo)" : mes;

  let dias_semana: string[] | undefined;
  if (/^\d{4}-\d{2}$/.test(mes)) {
    const [ys, ms] = mes.split("-");
    const calMap = new Map(
      monthDaysWithWeekday(Number(ys), Number(ms)).map((c) => [c.dia, c.weekday]),
    );
    dias_semana = grade.dias.map((r) => calMap.get(r[0]) || "");
  }

  return {
    empresa: { id: EMPRESA_SEED_ID, nome_publico: NOME_PUBLICO },
    setor: SETOR_DESCONEXAO,
    mes,
    atualizado_em: new Date().toISOString(),
    fonte: "sheets",
    status: "ok",
    mensagem: `${mesLabel} · ${tipos.fonte} · Grade: ${grade.tituloMes}`,
    painel_atualizado: meta.atualizado,
    nota_auditoria: grade.notaDuplicados || undefined,
    meses_disponiveis: ctx.mesesDisponiveis,
    fonte_planilha: "trabalho",
    fechado_link: null,
    fechado_nome: null,
    kpis,
    grade_tecnicos: {
      colunas: grade.colunas,
      dias: grade.dias,
      dias_semana,
      totais: grade.totais,
      fonte_grade: grade.fonteGrade,
    },
    ranking_tecnicos: ranking,
    por_cidade_mes: cidades.por_cidade_mes,
    evolucao_mensal: cidades.evolucao_mensal,
    por_tipo_servico: tipos.itens,
    tipos_total: tipos.total,
    // Quantidades only on team face — valores R$ ficam fora deste slice.
    a_pagar: [],
  };
}
