import {
  currentCalMes,
  getArquivoContext,
  humanizeFechadoError,
} from "./arquivo-sync";
import { normalizeMesParam, unionMeses } from "./periodo";
import {
  compareAmAx,
  emptyPgmPayload,
  parsePgmAmAxRows,
  parsePgmLiveSheet,
  summarizeAmAx,
  type PgmAmAxRow,
  type PgmConferencia,
  type PgmPayload,
  type PgmTema,
} from "./pgm-parse";
import { sheetsAuthOrNull } from "./sheets-client";
import { SPREADSHEET_D1_ID } from "./types";

function tabNameFor(tema: PgmTema): string {
  return tema === "iat" ? "PGM IAT" : "PGM NEUTRA";
}

export async function syncPgm(
  tema: PgmTema,
  rawMes = "ATUAL",
  refresh = false,
): Promise<PgmPayload> {
  const auth = sheetsAuthOrNull();
  if (!auth.ok) {
    return emptyPgmPayload(
      tema,
      rawMes,
      auth.reason || "Credencial Sheets indisponível.",
    );
  }
  if (!SPREADSHEET_D1_ID) {
    return emptyPgmPayload(
      tema,
      rawMes,
      "GOOGLE_SHEETS_D1_ID não configurado. Defina o secret da TESTE/D-1.",
    );
  }

  try {
    const ctx = await getArquivoContext(auth.sheets, refresh);
    const tab = tabNameFor(tema);
    const mesReqNorm = normalizeMesParam(rawMes);
    const mesTarget =
      mesReqNorm === "ATUAL"
        ? ctx.mesTrabalho || currentCalMes()
        : mesReqNorm;

    const liveRes = await auth.sheets.spreadsheets.values.batchGet({
      spreadsheetId: SPREADSHEET_D1_ID,
      ranges: [`'${tab}'!A1:AL`, `'${tab}'!AM6:AX`],
      valueRenderOption: "FORMATTED_VALUE",
    });

    const vrs = liveRes.data.valueRanges || [];
    const liveMain = (vrs[0]?.values || []) as unknown[][];
    const liveAmAxRaw = (vrs[1]?.values || []) as unknown[][];

    const parsedLive = parsePgmLiveSheet(liveMain);
    const allLiveAmAx = parsePgmAmAxRows(liveAmAxRaw);
    const amAxMeses = allLiveAmAx.map((r) => r.mes_ym);
    const meses_disponiveis = unionMeses(ctx.mesesDisponiveis, amAxMeses);

    const isTotal = mesTarget.toUpperCase() === "TOTAL";
    const isAno = /^\d{4}$/.test(mesTarget);
    const fechadoEntry =
      !isTotal && !isAno ? ctx.fechados.get(mesTarget) || null : null;

    // Caso 1: Mês de trabalho atual (e não marcado como FECHADO em ARQUIVO)
    if (!isTotal && !isAno && !fechadoEntry && mesTarget === ctx.mesTrabalho) {
      const monthAmAx = allLiveAmAx.filter((r) => r.mes_ym === mesTarget);
      const sum = summarizeAmAx(monthAmAx);
      return {
        atualizado_em: new Date().toISOString(),
        fonte: "sheets",
        status: "ok",
        tema,
        mes: mesTarget,
        mes_trabalho: ctx.mesTrabalho,
        meses_disponiveis,
        fonte_planilha: "trabalho",
        fechado_link: null,
        fechado_nome: null,
        titulo: parsedLive.titulo,
        regra: parsedLive.regra,
        datas_pagamento: parsedLive.datas_pagamento,
        valor_unitario: parsedLive.valor_unitario,
        valor_unitario_label: parsedLive.valor_unitario_label,
        tipos_nota: parsedLive.tipos_nota,
        blocos_ao_vivo: parsedLive.blocos,
        resumo_tecnicos: sum.resumo_tecnicos,
        linhas_am_ax: monthAmAx,
        totais: sum.totais,
        conferencia: {
          status: "trabalho",
          mensagem: `Mês de trabalho ao vivo (${mesTarget}) · valores direto da aba ${tab}.`,
          divergencias: [],
          linhas_teste: monthAmAx.length,
          linhas_fechado: 0,
          qtd_teste: sum.totais.total_qtd,
          qtd_fechado: 0,
          valor_teste: sum.totais.total_valor,
          valor_fechado: 0,
        },
      };
    }

    // Caso 2: TOTAL / Ano / Mês histórico ou fechado (AM:AX ao vivo conferido com FECHADO)
    const filteredAmAx = allLiveAmAx.filter((r) => {
      if (isTotal) return true;
      if (isAno) return r.mes_ym.startsWith(`${mesTarget}-`);
      return r.mes_ym === mesTarget;
    });

    let conferencia: PgmConferencia;
    let fechadoHeader: ReturnType<typeof parsePgmLiveSheet> | null = null;

    if (fechadoEntry) {
      try {
        const fechRes = await auth.sheets.spreadsheets.values.batchGet({
          spreadsheetId: fechadoEntry.id,
          ranges: [`'${tab}'!A1:AL6`, `'${tab}'!AM6:AX`],
          valueRenderOption: "FORMATTED_VALUE",
        });
        const fvrs = fechRes.data.valueRanges || [];
        fechadoHeader = parsePgmLiveSheet((fvrs[0]?.values || []) as unknown[][]);
        const fechAmAx = parsePgmAmAxRows((fvrs[1]?.values || []) as unknown[][]);
        conferencia = compareAmAx(allLiveAmAx, fechAmAx, mesTarget);
      } catch (err) {
        const motivo = humanizeFechadoError(err, fechadoEntry, auth.email);
        if (filteredAmAx.length === 0) {
          return {
            ...emptyPgmPayload(tema, mesTarget, motivo),
            mes_trabalho: ctx.mesTrabalho,
            meses_disponiveis,
            fechado_link: fechadoEntry.link || null,
            fechado_nome: fechadoEntry.nome || null,
          };
        }
        const sumTeste = summarizeAmAx(filteredAmAx);
        conferencia = {
          status: "conferir",
          mensagem: `conferir: não foi possível abrir o FECHADO para conferência (${motivo}). Exibindo AM:AX da TESTE ao vivo sem alteração.`,
          divergencias: [motivo],
          linhas_teste: filteredAmAx.length,
          linhas_fechado: 0,
          qtd_teste: sumTeste.totais.total_qtd,
          qtd_fechado: 0,
          valor_teste: sumTeste.totais.total_valor,
          valor_fechado: 0,
        };
      }
    } else if (!isTotal && !isAno && filteredAmAx.length === 0) {
      const msg = `sem dados: ${mesTarget} não possui linhas em ${tab}!AM:AX nem entrada VERIFICADO=SIM em ARQUIVO.`;
      return {
        ...emptyPgmPayload(tema, mesTarget, msg),
        mes_trabalho: ctx.mesTrabalho,
        meses_disponiveis,
      };
    } else {
      const sumTeste = summarizeAmAx(filteredAmAx);
      conferencia = {
        status: "sem_fechado",
        mensagem:
          isTotal || isAno
            ? `Histórico consolidado de ${tab}!AM:AX (${filteredAmAx.length} linhas).`
            : `Dados de ${tab}!AM:AX para ${mesTarget} (sem planilha FECHADO marcada VERIFICADO=SIM em ARQUIVO).`,
        divergencias: [],
        linhas_teste: filteredAmAx.length,
        linhas_fechado: 0,
        qtd_teste: sumTeste.totais.total_qtd,
        qtd_fechado: 0,
        valor_teste: sumTeste.totais.total_valor,
        valor_fechado: 0,
      };
    }

    const sum = summarizeAmAx(filteredAmAx);
    const unitarioFromRows = filteredAmAx.find((r) => r.unitario > 0);

    return {
      atualizado_em: new Date().toISOString(),
      fonte: "sheets",
      status: "ok",
      tema,
      mes: mesTarget,
      mes_trabalho: ctx.mesTrabalho,
      meses_disponiveis,
      fonte_planilha: "am_ax",
      fechado_link: fechadoEntry?.link || null,
      fechado_nome: fechadoEntry?.nome || null,
      titulo: fechadoHeader?.titulo || parsedLive.titulo,
      regra: fechadoHeader?.regra || parsedLive.regra,
      datas_pagamento:
        fechadoHeader?.datas_pagamento || parsedLive.datas_pagamento,
      valor_unitario:
        fechadoHeader?.valor_unitario ??
        unitarioFromRows?.unitario ??
        parsedLive.valor_unitario,
      valor_unitario_label:
        fechadoHeader?.valor_unitario_label &&
        fechadoHeader.valor_unitario_label !== "—"
          ? fechadoHeader.valor_unitario_label
          : unitarioFromRows?.unitario_label || parsedLive.valor_unitario_label,
      tipos_nota: fechadoHeader?.tipos_nota || parsedLive.tipos_nota,
      blocos_ao_vivo: [],
      resumo_tecnicos: sum.resumo_tecnicos,
      linhas_am_ax: filteredAmAx,
      totais: sum.totais,
      conferencia,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return emptyPgmPayload(tema, rawMes, `Falha ao ler ${tabNameFor(tema)}: ${msg}`);
  }
}
