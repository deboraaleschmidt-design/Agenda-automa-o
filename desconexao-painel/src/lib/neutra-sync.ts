import {
  getArquivoContext,
  humanizeFechadoError,
  resolveMesSource,
} from "./arquivo-sync";
import { mergeNeutraSheetRows } from "./neutra-merge";
import { buildNeutraFromBase } from "./neutra-engine";
import { emptyNeutraPayload, type NeutraPayload } from "./neutra-parse";
import { unionMeses } from "./periodo";
import { sheetsAuthOrNull } from "./sheets-client";
import { SPREADSHEET_NEUTRA_ID } from "./types";

async function fetchOptionalHist(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sheets: any,
  spreadsheetId: string,
): Promise<unknown[][]> {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: "'BASE NEUTRA HIST'!A1:Z",
      valueRenderOption: "FORMATTED_VALUE",
    });
    return (res.data.values || []) as unknown[][];
  } catch {
    return [];
  }
}

export async function syncNeutra(
  rawMes = "ATUAL",
  refresh = false,
): Promise<NeutraPayload> {
  const auth = sheetsAuthOrNull();
  if (!auth.ok) {
    return emptyNeutraPayload(
      rawMes,
      auth.reason || "Credencial Sheets indisponível.",
    );
  }
  if (!SPREADSHEET_NEUTRA_ID) {
    return emptyNeutraPayload(
      rawMes,
      "GOOGLE_SHEETS_NEUTRA_ID (ou GOOGLE_SHEETS_D1_ID) não configurado. Defina o secret da planilha Neutra/D-1 — sem id fixo no código.",
    );
  }

  const ctx = await getArquivoContext(auth.sheets, refresh);
  const source = resolveMesSource(ctx, rawMes);
  const mes = source.mes;
  const targetId =
    source.kind === "fechado" ? source.spreadsheetId : SPREADSHEET_NEUTRA_ID;

  try {
    const [batch, histRows] = await Promise.all([
      auth.sheets.spreadsheets.values.batchGet({
        spreadsheetId: targetId,
        ranges: [
          "'BASE NEUTRA'!A1:Z",
          "'PROMPT NEUTRA'!A1:Z",
          "'EQUIPE NEUTRA'!A1:H80",
        ],
        valueRenderOption: "FORMATTED_VALUE",
      }),
      fetchOptionalHist(auth.sheets, targetId),
    ]);
    const ranges = batch.data.valueRanges || [];
    const baseRows = ranges[0]?.values || [];
    const promptRows = ranges[1]?.values || [];
    const eqRows = ranges[2]?.values || [];
    const merged = mergeNeutraSheetRows({
      hist: histRows,
      base: baseRows,
      prompt: promptRows,
    });
    const built = buildNeutraFromBase({
      baseRows: merged.rows,
      equipeRows: eqRows,
      mes,
    });
    const avisos = [...(built.avisos || [])];
    avisos.unshift(
      `Fontes (${source.kind === "fechado" ? "FECHADO" : "TESTE ao vivo"}): ${merged.fontes.join(" → ") || "—"} · dedupe SA 1ª ocorrência (PROMPT > HIST > BASE).`,
    );
    if (!merged.histPresente) {
      avisos.push(
        "Aba BASE NEUTRA HIST ausente — histórico depende de PROMPT NEUTRA / FECHADO.",
      );
    }

    const meses_disponiveis = unionMeses(
      ctx.mesesDisponiveis,
      built.meses_disponiveis,
    );

    return {
      ...built,
      meses_disponiveis,
      mes_trabalho: ctx.mesTrabalho,
      fonte_planilha: source.kind,
      fechado_link: source.fechado?.link || null,
      fechado_nome: source.fechado?.nome || null,
      avisos,
    };
  } catch (error) {
    if (source.kind === "fechado" && source.fechado) {
      return {
        ...emptyNeutraPayload(
          mes,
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
    const hint = msg.toLowerCase().includes("permission")
      ? ` Sem permissão na planilha Neutra/D-1. Compartilhe com ${auth.email} como Leitor.`
      : "";
    return {
      ...emptyNeutraPayload(mes, `Falha ao ler Neutra: ${msg}.${hint}`),
      meses_disponiveis: ctx.mesesDisponiveis,
      mes_trabalho: ctx.mesTrabalho,
    };
  }
}
