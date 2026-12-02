import {
  getArquivoContext,
  humanizeFechadoError,
  resolveMesSource,
} from "./arquivo-sync";
import { buildIatFromBase } from "./iat-base-engine";
import {
  emptyIatPayload,
  parsePainelOk,
  type IatPayload,
} from "./iat-parse";
import { unionMeses } from "./periodo";
import { sheetsAuthOrNull } from "./sheets-client";
import { SPREADSHEET_D1_ID } from "./types";

export async function syncIat(
  rawMes = "TOTAL",
  refresh = false,
): Promise<IatPayload> {
  const auth = sheetsAuthOrNull();
  if (!auth.ok) {
    return emptyIatPayload(rawMes, auth.reason);
  }
  if (!SPREADSHEET_D1_ID) {
    return emptyIatPayload(
      rawMes,
      "GOOGLE_SHEETS_D1_ID não configurado. Defina o secret da D-1.",
    );
  }

  const ctx = await getArquivoContext(auth.sheets, refresh);
  const source = resolveMesSource(ctx, rawMes);
  const mes = source.mes;

  try {
    const res = await auth.sheets.spreadsheets.values.batchGet({
      spreadsheetId: source.spreadsheetId,
      ranges: [
        // DP:EB = colunas novas SET (18/11); EB cobre o bloco.
        "'BASE IAT'!A1:EB",
        // PROMPT IAT (#13) + BASE, sem duplicar no motor.
        "'PROMPT IAT'!A1:EB",
        "EQUIPE!A1:F40",
        "'PAINEL OK'!A1:J200",
      ],
      valueRenderOption: "FORMATTED_VALUE",
    });
    const ranges = res.data.valueRanges || [];
    const baseRows = ranges[0]?.values || [];
    const promptRows = ranges[1]?.values || [];
    const eqRows = ranges[2]?.values || [];
    const painelOkRows = ranges[3]?.values || [];
    const built = buildIatFromBase({
      baseRows,
      promptRows,
      equipeRows: eqRows,
      mes,
    });

    const fromSheet = parsePainelOk(painelOkRows);
    const painel_ok = fromSheet.resumo
      ? {
          resumo: fromSheet.resumo,
          tecnicos: fromSheet.tecnicos,
          irreprodutiveis: [
            `Fonte: aba PAINEL OK (${source.kind === "fechado" ? "FECHADO" : "TESTE ao vivo"} · só leitura).`,
          ],
        }
      : {
          resumo: built.painel_ok.resumo,
          tecnicos: built.painel_ok.tecnicos,
          irreprodutiveis: [
            ...(built.painel_ok.irreprodutiveis || []),
            "Aba PAINEL OK sem resumo legível — fallback BASE IAT.",
          ],
        };

    const meses_disponiveis = unionMeses(
      ctx.mesesDisponiveis,
      built.meses_disponiveis,
    );

    return {
      atualizado_em: new Date().toISOString(),
      fonte: "sheets",
      status: "ok",
      titulo: built.titulo,
      dados_ate: built.dados_ate,
      dados_ate_br: built.dados_ate_br,
      meses_disponiveis,
      mes: built.mes,
      mes_aba: built.mes_aba,
      mes_trabalho: ctx.mesTrabalho,
      fonte_planilha: source.kind,
      fechado_link: source.fechado?.link || null,
      fechado_nome: source.fechado?.nome || null,
      blocos: built.blocos,
      resumo: built.resumo,
      ranking: built.ranking,
      painel_ok,
      retorno: built.retorno,
      equipe: built.equipe,
    };
  } catch (error) {
    if (source.kind === "fechado" && source.fechado) {
      return {
        ...emptyIatPayload(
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
      ? ` Sem permissão na D-1. Compartilhe com ${auth.email} como Leitor.`
      : "";
    return {
      ...emptyIatPayload(mes, `Falha ao ler D-1: ${msg}.${hint}`),
      meses_disponiveis: ctx.mesesDisponiveis,
      mes_trabalho: ctx.mesTrabalho,
    };
  }
}
