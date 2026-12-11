import { getArquivoContext } from "./arquivo-sync";
import { unionMeses } from "./periodo";
import {
  emptyRetornosPayload,
  mesesFromRetornos,
  parseRetornosSheet,
  type RetornosPayload,
} from "./retornos-parse";
import { sheetsAuthOrNull } from "./sheets-client";
import { SPREADSHEET_D1_ID } from "./types";

/**
 * Retornos é acumulado e NÃO retroativo: sempre lê RETORNOS!A1:V da TESTE ao vivo.
 */
export async function syncRetornos(refresh = false): Promise<RetornosPayload> {
  const auth = sheetsAuthOrNull();
  if (!auth.ok) return emptyRetornosPayload(auth.reason);
  if (!SPREADSHEET_D1_ID) {
    return emptyRetornosPayload(
      "GOOGLE_SHEETS_D1_ID não configurado. Defina o secret da D-1.",
    );
  }
  const ctx = await getArquivoContext(auth.sheets, refresh);
  try {
    const res = await auth.sheets.spreadsheets.values.batchGet({
      spreadsheetId: SPREADSHEET_D1_ID,
      ranges: ["RETORNOS!A1:V"],
      valueRenderOption: "FORMATTED_VALUE",
    });
    const rows = res.data.valueRanges?.[0]?.values || [];
    const { layout, ...parsed } = parseRetornosSheet(rows);
    if (!layout) {
      return {
        ...emptyRetornosPayload(
          "Cabeçalho do detalhe não encontrado na aba RETORNOS (esperado: Técnico do PAI · Contrato · Mês do retorno).",
        ),
        fonte: "sheets",
        status: "sem_dados",
        titulo: parsed.titulo,
        meses_disponiveis: ctx.mesesDisponiveis,
        mes_trabalho: ctx.mesTrabalho,
      };
    }
    const mesesLinhas = mesesFromRetornos([
      ...parsed.com_historico,
      ...parsed.sem_historico,
    ]);
    const meses = unionMeses(ctx.mesesDisponiveis, mesesLinhas);
    return {
      atualizado_em: new Date().toISOString(),
      fonte: "sheets",
      status: "ok",
      ...parsed,
      meses_disponiveis: meses,
      mes_trabalho: ctx.mesTrabalho,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const hint = msg.toLowerCase().includes("permission")
      ? ` Sem permissão na D-1. Compartilhe com ${auth.email} como Leitor.`
      : "";
    return {
      ...emptyRetornosPayload(`Falha ao ler RETORNOS: ${msg}.${hint}`),
      meses_disponiveis: ctx.mesesDisponiveis,
      mes_trabalho: ctx.mesTrabalho,
    };
  }
}
