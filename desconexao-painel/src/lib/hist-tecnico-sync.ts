import {
  getArquivoContext,
  humanizeFechadoError,
  resolveMesSource,
} from "./arquivo-sync";
import {
  emptyHistTecnicoPayload,
  extractMesesFromHistCards,
  parseHistoricoTecnico,
  type HistTecnicoPayload,
} from "./hist-tecnico-parse";
import { unionMeses } from "./periodo";
import { sheetsAuthOrNull } from "./sheets-client";
import { SPREADSHEET_D1_ID } from "./types";

export async function syncHistTecnico(
  rawMes = "TOTAL",
  refresh = false,
): Promise<HistTecnicoPayload> {
  const auth = sheetsAuthOrNull();
  if (!auth.ok) return emptyHistTecnicoPayload(auth.reason);
  if (!SPREADSHEET_D1_ID) {
    return emptyHistTecnicoPayload(
      "GOOGLE_SHEETS_D1_ID não configurado. Defina o secret da D-1.",
    );
  }

  const ctx = await getArquivoContext(auth.sheets, refresh);
  const source = resolveMesSource(ctx, rawMes);

  try {
    const res = await auth.sheets.spreadsheets.values.batchGet({
      spreadsheetId: source.spreadsheetId,
      ranges: ["'HISTÓRICO TÉCNICO'!A1:N"],
      valueRenderOption: "FORMATTED_VALUE",
    });
    const rows = res.data.valueRanges?.[0]?.values || [];
    const parsed = parseHistoricoTecnico(rows);
    const mesesCards = extractMesesFromHistCards(
      parsed.cards,
      `${parsed.titulo} ${parsed.periodo_nota}`,
    );
    const meses_disponiveis = unionMeses(ctx.mesesDisponiveis, mesesCards);
    return {
      atualizado_em: new Date().toISOString(),
      fonte: "sheets",
      status: "ok",
      titulo: parsed.titulo,
      periodo_nota: parsed.periodo_nota,
      ordem_nota: parsed.ordem_nota,
      cards: parsed.cards,
      meses_disponiveis,
      mes_trabalho: ctx.mesTrabalho,
      fonte_planilha: source.kind,
      fechado_link: source.fechado?.link || null,
      fechado_nome: source.fechado?.nome || null,
    };
  } catch (error) {
    if (source.kind === "fechado" && source.fechado) {
      return {
        ...emptyHistTecnicoPayload(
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
      ...emptyHistTecnicoPayload(`Falha ao ler Histórico Técnico: ${msg}.${hint}`),
      meses_disponiveis: ctx.mesesDisponiveis,
      mes_trabalho: ctx.mesTrabalho,
    };
  }
}
