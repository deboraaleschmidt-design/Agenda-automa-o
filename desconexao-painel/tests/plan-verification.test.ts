import assert from "node:assert/strict";
import test from "node:test";
import {
  detectMesFromText,
  parseArquivoRows,
  resolveMesSource,
  type ArquivoContext,
} from "../src/lib/arquivo-sync";
import {
  extractMesesFromHistCards,
  filterCardMes,
  parseHistoricoTecnico,
} from "../src/lib/hist-tecnico-parse";
import { buildIatFromBase } from "../src/lib/iat-base-engine";
import { parseIatSheet } from "../src/lib/iat-parse";
import { parseDesconexaoFechado } from "../src/lib/painel-parse";
import {
  daysInMonth,
  monthDaysWithWeekday,
  normalizeMesParam,
  unionMeses,
} from "../src/lib/periodo";
import {
  compareAmAx,
  parsePgmAmAxRows,
  parsePgmDatasA3,
  parsePgmLiveSheet,
  summarizeAmAx,
} from "../src/lib/pgm-parse";
import { isDesligado } from "../src/lib/iat-desligados";
import {
  buildMediaCartao,
  buildMediaPorTecnicoRows,
  bundleFromRanking,
  comProducaoNoPeriodo,
  dedupeMeses,
  farolImprodutivas,
  farolProducao,
  farolRetornos,
  mediaAnoDoTecnico,
  mediaAnoMesesFechados,
  mediaPorTecnico,
  mesesComparacao,
  mesesDoAno,
  statsFromRanking,
  tendenciaProd,
  type MesAtividadeStats,
  type MesTechBundle,
} from "../src/lib/iat-resumo";
import {
  emptyRetornosPayload,
  mesesFromRetornos,
  mesOfRetorno,
  parseRetornosSheet,
  ymFromMesAbrev,
} from "../src/lib/retornos-parse";

test("periodo: normalizeMesParam, daysInMonth (28-31) e monthDaysWithWeekday", () => {
  assert.equal(normalizeMesParam("202611"), "2026-11");
  assert.equal(normalizeMesParam("2026-11"), "2026-11");
  assert.equal(normalizeMesParam(" atual "), "ATUAL");
  assert.equal(normalizeMesParam("total"), "TOTAL");
  assert.equal(normalizeMesParam("2026"), "2026");

  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2026, 11), 30);
  assert.equal(daysInMonth(2026, 12), 31);

  const nov = monthDaysWithWeekday(2026, 11);
  assert.equal(nov.length, 30);
  assert.equal(nov[0].dia, 1);
  assert.equal(nov[0].weekday, "DOM");

  const fev = monthDaysWithWeekday(2026, 2);
  assert.equal(fev.length, 28);
  assert.deepEqual(
    unionMeses(["202611", "2026-09"], ["2026-11", "2026-12"]),
    ["2026-09", "2026-11", "2026-12"],
  );
});

test("arquivo-sync: VERIFICADO=SIM, última linha vence e nunca ID hardcoded", () => {
  const rows = [
    ["MES", "ARQUIVO", "NOME DO ARQUIVO", "VERIFICADO", "ID DO ARQUIVO", "OBS"],
    [
      "202610",
      "https://docs.google.com/spreadsheets/d/id_out_antigo_1234567890/edit",
      "OUTUBRO ANTIGO",
      "SIM",
      "id_out_antigo_1234567890",
      "antigo",
    ],
    [
      "202610",
      "https://docs.google.com/spreadsheets/d/id_out_novo_1234567890/edit",
      "OUTUBRO FINAL",
      "SIM",
      "",
      "substituiu",
    ],
    [
      "202611",
      "https://docs.google.com/spreadsheets/d/id_nov_naoverif_12345/edit",
      "NOVEMBRO RASCUNHO",
      "NÃO",
      "id_nov_naoverif_12345",
      "pendente",
    ],
    [
      "2026-09",
      "https://docs.google.com/spreadsheets/d/id_set_ok_12345678901/edit",
      "SETEMBRO",
      "sim",
      "id_set_ok_12345678901",
      "",
    ],
  ];

  const { allByMes, fechados } = parseArquivoRows(rows);
  assert.equal(allByMes.size, 3);
  assert.equal(fechados.size, 2);
  assert.equal(fechados.get("2026-10")?.id, "id_out_novo_1234567890");
  assert.equal(fechados.get("2026-10")?.nome, "OUTUBRO FINAL");
  assert.equal(fechados.get("2026-09")?.id, "id_set_ok_12345678901");
  assert.equal(fechados.has("2026-11"), false);

  assert.equal(detectMesFromText("DEZEMBRO 2026 · AO VIVO"), "2026-12");
  assert.equal(detectMesFromText("NOVEMBRO/2026"), "2026-11");

  const ctx: ArquivoContext = {
    mesTrabalho: "2026-12",
    fechados,
    pgmMeses: ["2026-10", "2026-11"],
    mesesDisponiveis: ["2026-09", "2026-10", "2026-11", "2026-12"],
  };
  const srcOut = resolveMesSource(ctx, "202610");
  assert.equal(srcOut.kind, "fechado");
  assert.equal(srcOut.spreadsheetId, "id_out_novo_1234567890");
  const srcAtual = resolveMesSource(ctx, "ATUAL");
  assert.equal(srcAtual.kind, "trabalho");
  assert.equal(srcAtual.mes, "2026-12");
});

test("pgm-parse: grade ao vivo 30 dias, datas A3, AM:AX e conferência com aviso conferir", () => {
  const days = Array.from({ length: 30 }, (_, i) => String(i + 1));
  const wds = Array.from({ length: 30 }, (_, i) =>
    ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"][i % 7],
  );
  const vals = Array.from({ length: 30 }, (_, i) => (i === 0 ? "2" : "0"));
  const liveRows = [
    ["PGM IAT — PAGAMENTO PJ · NOVEMBRO 2026"],
    ["Regra: 1ª Q dias 01–15 · 2ª Q dias 16–30"],
    ["PAGAMENTO PJ · 1ª quinzena (01–15): pago em 20/11 · 2ª quinzena (16–30): pago em 05/12"],
    ["VALOR POR INSTALAÇÃO (R$)", "R$ 35,00"],
    ["TIPOS (LPU): INSTALAÇÃO"],
    [],
    ["QUANTIDADE DE INSTALAÇÕES POR DIA"],
    ["", ...wds, ""],
    ["TÉCNICO", ...days, "TOTAL"],
    ["JOÃO", ...vals, "2"],
    ["TOTAL", ...vals, "2"],
  ];

  const live = parsePgmLiveSheet(liveRows);
  assert.equal(live.valor_unitario, 35);
  assert.equal(live.blocos.length, 1);
  assert.equal(live.blocos[0].diasHeader.length, 31); // 30 dias + TOTAL
  assert.equal(live.blocos[0].diasSemana.length, 31);
  assert.deepEqual(parsePgmDatasA3(live.datas_pagamento), {
    q1PagoEm: "pago em 20/11",
    q2PagoEm: "pago em 05/12",
  });

  const amAxTeste = parsePgmAmAxRows([
    [
      "MES",
      "TECNICO",
      "VINCULO",
      "BASE / AREA",
      "DATA",
      "QUINZENA",
      "QTD",
      "UNITARIO",
      "VALOR",
      "ACUMULADO",
      "FONTE",
      "ATUALIZADO EM",
    ],
    [
      "202611",
      "JOÃO",
      "PJ",
      "LESTE",
      "05/11/2026",
      "1ª",
      "2",
      "R$ 35,00",
      "R$ 70,00",
      "R$ 70,00",
      "PGM IAT",
      "2026-11-30",
    ],
  ]);
  const sum = summarizeAmAx(amAxTeste);
  assert.equal(sum.totais.total_qtd, 2);
  assert.equal(sum.totais.total_valor, 70);

  const okConf = compareAmAx(amAxTeste, amAxTeste, "2026-11");
  assert.equal(okConf.status, "ok");

  const amAxFechadoDiv = [
    { ...amAxTeste[0], qtd: 3, valor: 105 },
  ];
  const divConf = compareAmAx(amAxTeste, amAxFechadoDiv, "2026-11");
  assert.equal(divConf.status, "conferir");
  assert.match(divConf.mensagem, /conferir/i);
  assert.equal(divConf.valor_teste, 70);
  assert.equal(divConf.valor_fechado, 105);
});

test("hist-tecnico-parse: suporta todos os 12 meses (incl. DEZEMBRO), sem preço e filtro", () => {
  const rows: unknown[][] = [
    ["HISTÓRICO TÉCNICO"],
    ["PERÍODO: SETEMBRO A DEZEMBRO 2026"],
    [],
    [],
    [],
    ["CARLOS", "", "", "PJ"],
    ["PERÍODO: 10 atividades · 10 tarefas", "", "", ""],
    ["DEZEMBRO (3 visitas)", "", "", ""],
    ["INSTALAÇÃO FIBRA", "3", "R$ 50,00", "R$ 150,00"],
    ["ATIVIDADE NOVA", "2", "sem preço", "sem preço"],
    ["SUBTOTAL DEZEMBRO", "5", "", "R$ 150,00"],
    ["TOTAL DO PERÍODO", "5", "", "R$ 150,00"],
  ];

  const parsed = parseHistoricoTecnico(rows);
  assert.equal(parsed.cards.length, 1);
  assert.equal(parsed.cards[0].tecnico, "CARLOS");
  assert.equal(parsed.cards[0].vinculo, "PJ");
  assert.equal(parsed.cards[0].meses[0].chave, "DEZ");
  assert.equal(parsed.cards[0].meses[0].linhas[1].sem_preco, true);

  const meses = extractMesesFromHistCards(parsed.cards, parsed.periodo_nota);
  assert.deepEqual(meses, ["2026-12"]);

  const filt = filterCardMes(parsed.cards[0], "202612");
  assert.equal(filt.meses.length, 1);
  const filtVazio = filterCardMes(parsed.cards[0], "2026-11");
  assert.equal(filtVazio.meses.length, 0);
});

test("painel-parse: parseDesconexaoFechado lê cabeçalho com dias da semana, só nome e totais", () => {
  const days = Array.from({ length: 30 }, (_, i) => String(i + 1));
  const wds = Array.from({ length: 30 }, () => "Seg");
  const gVals = Array.from({ length: 30 }, (_, i) => (i === 0 ? "4" : "0"));
  const rows: unknown[][] = [
    ["DESCONEXÃO · NOVEMBRO 2026"],
    ["", ...wds, ""],
    ["TÉCNICO", ...days, "TOTAL"],
    ["GUILHERME DE SOUZA (Z698465)", ...gVals, "4"],
    ["TOTAL", ...gVals, "4"],
  ];

  const out = parseDesconexaoFechado(rows, "202611");
  assert.equal(out.recolhidos, 4);
  assert.equal(out.colunas.length, 1);
  assert.equal(out.colunas[0].nome, "Guilherme De Souza");
  assert.equal(out.dias.length, 1);
  assert.equal(out.dias_semana[0], "Seg");
  assert.equal(out.ranking[0].volume, 4);
});

test("iat-base-engine & iat-parse: grade de fevereiro com 28 dias reais e cabeçalho semanal", () => {
  const baseRows: unknown[][] = [
    ["DATA", "LOGIN", "QUEM", "STATUS", "TIPO"],
    ["05/02/2026", "L01", "MARCOS", "CONCLUIDO", "INSTALAÇÃO"],
  ];
  const equipeRows: unknown[][] = [
    ["LOGIN", "NOME", "BASE", "VINCULO"],
    ["L01", "MARCOS", "CANOAS", "PJ"],
  ];
  const iat = buildIatFromBase({
    baseRows,
    equipeRows,
    mes: "202602",
  });
  assert.equal(iat.mes, "2026-02");
  assert.equal(iat.blocos.length > 0, true);
  assert.equal(iat.blocos[0].diasHeader.length, 28);
  assert.equal(iat.blocos[0].diasSemanaHeader?.length, 28);
  assert.equal(iat.blocos[0].diasSemanaHeader?.[0], "DOM");

  const parsedIat = parseIatSheet([
    ["IAT — NOVEMBRO 2026"],
    ["PRODUTIVAS · CANOAS"],
    ["", "Dom", "Seg", "Ter"],
    ["TÉCNICO", "1", "2", "3", "TOTAL"],
    ["MARCOS", "1", "0", "0", "1"],
  ]);
  assert.equal(parsedIat.blocos.length, 1);
  assert.equal(parsedIat.blocos[0].diasHeader.length, 3);
  assert.deepEqual(parsedIat.blocos[0].diasSemanaHeader, ["Dom", "Seg", "Ter"]);
});

test("retornos-parse: acumulado e meses_disponiveis dinâmicos", () => {
  const rows: unknown[][] = [
    ["RETORNOS ACUMULADOS"],
    ["PERÍODO: SETEMBRO A DEZEMBRO 2026"],
    ["Total: 2 retornos · 2 contratos"],
    ["CONTRATO", "N_RETORNO", "DATA_PAI", "TECNICO_PAI", "COD", "FECH_PAI", "DATA_RET", "DATA_HORA", "TEC_ATENDEU", "FECH", "MOTIVO", "", "OBS", "", "", "", "", "", "", "", "", "GRUPO"],
    ["123456", "1", "10/11/2026", "ANA", "", "", "12/11/2026", "", "ANA", "OK", "SINAL", "", "", "", "", "", "", "", "", "", "", "COM HISTÓRICO"],
    ["654321", "1", "01/12/2026", "ANA", "", "", "02/12/2026", "", "ANA", "OK", "SINAL", "", "", "", "", "", "", "", "", "", "", "SEM HISTÓRICO TCI"],
  ];
  const r = parseRetornosSheet(rows);
  assert.equal(r.com_historico.length, 1);
  assert.equal(r.sem_historico.length, 1);
  const meses = mesesFromRetornos([...r.com_historico, ...r.sem_historico]);
  assert.deepEqual(meses, ["2026-11", "2026-12"]);
});

function retornosLayoutNovo(detalhe: string[][]): unknown[][] {
  return [
    ["T.ESTRATÉGICO · RETORNOS · DADOS ATÉ 10/12"],
    ["MÊS ▸", "dez./2026", "Escolha o mês na lista amarela"],
    ["DEZ/2026 · 3 retornos · 1 em garantia (até 30 dias) · 1 acima de 30 dias · 1 sem dados"],
    ["Garantia = retorno até 30 dias depois do PAI."],
    [],
    ["1 · OFENSOR DO MÊS"],
    ["Técnico PAI", "Retornos", "Contratos"],
    ["ANA", "1", "1"],
    [],
    ["DETALHE DE CADA RETORNO · todos os meses"],
    [
      "Técnico do PAI", "Técnico que atendeu", "Nº do retorno", "Fechamento do retorno (cód. + descrição)",
      "Contrato", "Data do PAI", "Tipo do PAI", "Data / hora do atendimento", "Dias PAI → atendimento",
      "Situação", "Mês do retorno", "Status do retorno", "Retornos no contrato", "Mesmo técnico do PAI?",
      "Motivo (texto da fonte)", "Outros códigos de baixa", "Observação", "Nº WO do PAI", "Nº WO do retorno",
      "Data de abertura", "PAI · OS executada", "PAI · fechamento",
    ],
    ...detalhe,
  ];
}

test("retornos-parse: layout novo (cabeçalho por nome, Situação, Mês do retorno)", () => {
  const linha = (tecPai: string, contrato: string, situacao: string, mes: string, atend: string) => [
    tecPai, "BRUNO", "1", "536 - RECONFIGURADO ROTEADOR", contrato, "01/11/2026", "Instalacao",
    atend, "5", situacao, mes, "concluído", "1", "NÃO", "", "—", "obs", "W1", "W2", "01/12/26 10:00",
    "1 - ADESAO", "409 - SERVICO CONCLUIDO",
  ];
  const rows = retornosLayoutNovo([
    linha("ANA", "111", "GARANTIA", "DEZ/2026", "02/12/2026 · 10:00 – 11:00"),
    linha("CARLA", "222", ">30 DIAS", "DEZ/2026", "05/12/2026 · 10:00 – 11:00"),
    linha("—", "222", "SEM DADOS", "DEZ/2026", "06/12/2026 · 10:00 – 11:00"),
    linha("ANA", "333", "GARANTIA", "NOV/2026", "30/11/2026 · 10:00 – 11:00"),
  ]);
  const r = parseRetornosSheet(rows);
  assert.equal(r.layout, "novo");
  assert.equal(r.com_historico.length, 3);
  assert.equal(r.sem_historico.length, 1);
  assert.equal(r.sem_historico[0].situacao, "SEM DADOS");
  assert.ok(r.com_historico.some((l) => l.situacao === ">30 DIAS"));
  const ana = r.com_historico[0];
  assert.equal(ana.tecnico_pai, "ANA");
  assert.equal(ana.tecnico_atendeu, "BRUNO");
  assert.equal(ana.contrato, "111");
  assert.equal(ana.fechamento, "536 - RECONFIGURADO ROTEADOR");
  assert.equal(ana.pai_codigos, "1 - ADESAO");
  assert.equal(ana.pai_fechamento, "409 - SERVICO CONCLUIDO");
  assert.equal(ana.mes_retorno, "2026-12");

  const todas = [...r.com_historico, ...r.sem_historico];
  assert.deepEqual(mesesFromRetornos(todas), ["2026-11", "2026-12"]);
  const dez = todas.filter((l) => mesOfRetorno(l) === "2026-12");
  assert.equal(dez.length, 3);

  assert.ok(r.resumo);
  assert.equal(r.resumo.total_retornos, 4);
  assert.equal(r.resumo.contratos, 3);
  assert.equal(r.resumo.contratos_2plus, 1);
  assert.equal(r.resumo.sem_historico, 1);
  assert.equal(r.resumo.com_historico, 3);
  assert.equal(r.resumo.nov, 1);
  assert.match(r.resumo.texto, /^DEZ\/2026 · 3 retornos/);

  assert.ok(!r.periodo_nota.includes("▸"));
  assert.match(r.periodo_nota, /^Garantia/);
  assert.ok(!JSON.stringify(r).includes("Claro"));
});

test("retornos-parse: «Mês do retorno» abreviado → YYYY-MM", () => {
  assert.equal(ymFromMesAbrev("DEZ/2026"), "2026-12");
  assert.equal(ymFromMesAbrev("set/2026"), "2026-09");
  assert.equal(ymFromMesAbrev("—"), null);
});

test("retornos-parse: cabeçalho ausente → sem dados (sem 0 inventado)", () => {
  const rows: unknown[][] = [
    ["T.ESTRATÉGICO · RETORNOS"],
    ["MÊS ▸", "dez./2026"],
    ["DEZ/2026 · 19 retornos"],
    ["Técnico X", "Outra coisa"],
  ];
  const r = parseRetornosSheet(rows);
  assert.equal(r.layout, null);
  assert.equal(r.resumo, null);
  assert.equal(r.periodo_nota, "");
  assert.equal(r.com_historico.length + r.sem_historico.length, 0);
  const vazio = emptyRetornosPayload("x");
  assert.equal(vazio.resumo, null);
});

test("iat-resumo: faróis, dedupe, parcial, desligados e sem 0 inventado", () => {
  const rows = [
    { tecnico: "Ana", base: "CANOAS", produtivas: 100, improdutivas: 10 },
    { tecnico: "Bruno", base: "CANOAS", produtivas: 90, improdutivas: 10 },
    { tecnico: "Carla", base: "CANOAS", produtivas: 50, improdutivas: 50 },
    { tecnico: "Zero", base: "CANOAS", produtivas: 0, improdutivas: 0 },
  ];
  assert.equal(comProducaoNoPeriodo(rows).length, 3);

  const prod = farolProducao(rows);
  assert.equal(prod.length, 3);
  assert.equal(prod[0].tecnico, "Ana");
  assert.equal(prod[0].destaqueMax, true);
  assert.equal(prod[0].nivel, "verde");
  const carla = prod.find((r) => r.tecnico === "Carla");
  assert.ok(carla);
  assert.equal(carla!.nivel, "vermelho");
  assert.equal(carla!.rotulo, "oportunidade de melhoria");

  const improd = farolImprodutivas(rows);
  assert.equal(improd[0].tecnico, "Carla"); // % desc
  const carlaImp = improd.find((r) => r.tecnico === "Carla");
  assert.ok(carlaImp);
  assert.equal(carlaImp!.destaqueMax, true);
  assert.equal(carlaImp!.nivel, "vermelho");

  const retSemFonte = farolRetornos(rows, [], {
    periodoTemRetornosNaFonte: false,
  });
  assert.ok(retSemFonte.every((r) => r.taxa === null));

  const ret = farolRetornos(
    rows,
    [
      { tecnico: "Carla", retornos: 20 },
      { tecnico: "Ana", retornos: 2 },
    ],
    { periodoTemRetornosNaFonte: true },
  );
  assert.equal(ret[0].tecnico, "Carla"); // % desc
  const carlaRet = ret.find((r) => r.tecnico === "Carla");
  assert.ok(carlaRet);
  assert.equal(carlaRet!.destaqueMax, true);
  assert.ok(carlaRet!.taxa !== null);

  const empty = farolProducao([]);
  assert.equal(empty.length, 0);

  assert.deepEqual(
    mesesDoAno("2026", ["2026-11", "2026-12", "2026-11", "2026-09"]),
    ["2026-09", "2026-11", "2026-12"],
  );
  assert.deepEqual(dedupeMeses(["2026-11", "202611", "2026-11"]), ["2026-11"]);

  const cmp = mesesComparacao("TOTAL", ["2026-09", "2026-10", "2026-11"]);
  assert.equal(cmp.atual, "2026-11");
  assert.equal(cmp.anterior, "2026-10");

  const tendParcial = tendenciaProd(
    [
      {
        tecnico: "Ana",
        base: "CANOAS",
        produtivas: 40,
        improdutivas: 0,
        diasTrabalhados: 10,
      },
    ],
    [
      {
        tecnico: "Ana",
        base: "CANOAS",
        produtivas: 100,
        improdutivas: 0,
        diasTrabalhados: 20,
      },
    ],
    { mesParcial: true },
  );
  assert.equal(tendParcial[0].direcao, "parcial");
  assert.equal(tendParcial[0].parcial, true);

  const tendFechado = tendenciaProd(
    [{ tecnico: "Ana", base: "CANOAS", produtivas: 40, improdutivas: 0 }],
    [{ tecnico: "Ana", base: "CANOAS", produtivas: 100, improdutivas: 0 }],
    { mesParcial: false },
  );
  assert.equal(tendFechado[0].direcao, "baixa");

  // Só quem tem produção no mês atual entra na tendência
  const tendFiltro = tendenciaProd(
    [{ tecnico: "Ana", base: "CANOAS", produtivas: 10, improdutivas: 0 }],
    [
      { tecnico: "Ana", base: "CANOAS", produtivas: 10, improdutivas: 0 },
      { tecnico: "Deivison", base: "CANOAS", produtivas: 50, improdutivas: 0 },
    ],
  );
  assert.equal(tendFiltro.length, 1);
  assert.equal(tendFiltro[0].tecnico, "Ana");

  assert.equal(isDesligado("MARCUS VINICIUS FRANZ DOS SANTOS"), true);
  assert.equal(isDesligado("Deivison Luis Rosa da Silva"), true);
  assert.equal(isDesligado("Ana Silva"), false);
});

test("iat-resumo: médias por técnico mês vs ano (cartões)", () => {
  assert.equal(mediaPorTecnico(100, 4), 25);
  assert.equal(mediaPorTecnico(null, 4), null);
  assert.equal(mediaPorTecnico(10, 0), null);

  const nov: MesAtividadeStats = {
    ym: "2026-11",
    nTecnicos: 4,
    sumProdutivas: 400,
    sumImprodutivas: 40,
    sumRetornos: 8,
    mediaDiasTrabalhados: 20,
  };
  const out: MesAtividadeStats = {
    ym: "2026-10",
    nTecnicos: 4,
    sumProdutivas: 360,
    sumImprodutivas: 48,
    sumRetornos: 12,
    mediaDiasTrabalhados: 20,
  };
  const dezAberto: MesAtividadeStats = {
    ym: "2026-12",
    nTecnicos: 3,
    sumProdutivas: 90,
    sumImprodutivas: 30,
    sumRetornos: null, // sem linhas
    mediaDiasTrabalhados: 8,
  };

  const serie = [out, nov, dezAberto];
  // mediaAno só meses fechados — fixar "agora" em dez/2026
  const nowDez = new Date("2026-12-10T15:00:00Z");
  const mediaAnoProd = mediaAnoMesesFechados(serie, "produtivas", nowDez);
  assert.ok(mediaAnoProd !== null);
  // (400/4 + 360/4) / 2 = (100+90)/2 = 95
  assert.equal(mediaAnoProd, 95);

  const cardProd = buildMediaCartao("produtivas", nov, serie, {
    mesParcial: false,
    now: nowDez,
  });
  assert.equal(cardProd.mediaMes, 100);
  assert.equal(cardProd.mediaAno, 95);
  assert.equal(cardProd.nivel, "verde");
  assert.equal(cardProd.direcao, "alta");

  const cardRetSem = buildMediaCartao("retornos", dezAberto, serie, {
    mesParcial: true,
    now: nowDez,
  });
  assert.equal(cardRetSem.mediaMes, null);
  assert.equal(cardRetSem.nivel, "sem_dados");

  const cardBaixa = buildMediaCartao(
    "produtivas",
    {
      ym: "2026-11",
      nTecnicos: 4,
      sumProdutivas: 200, // média 50 < 85% de 95
      sumImprodutivas: 10,
      sumRetornos: 1,
      mediaDiasTrabalhados: 20,
    },
    serie,
    { mesParcial: false, now: nowDez },
  );
  assert.equal(cardBaixa.nivel, "vermelho");
  assert.equal(cardBaixa.rotulo, "oportunidade de melhoria");

  const cardParcial = buildMediaCartao("produtivas", dezAberto, serie, {
    mesParcial: true,
    now: nowDez,
  });
  assert.equal(cardParcial.parcial, true);
  // queda diária não vira vermelho
  assert.notEqual(cardParcial.nivel, "vermelho");
  assert.equal(cardParcial.direcao, "parcial");

  const stats = statsFromRanking(
    "2026-11",
    [
      { tecnico: "Ana", base: "CANOAS", produtivas: 50, improdutivas: 5 },
      { tecnico: "Bruno", base: "CANOAS", produtivas: 50, improdutivas: 5 },
      { tecnico: "Zero", base: "CANOAS", produtivas: 0, improdutivas: 0 },
    ],
    [{ tecnico: "Ana", retornos: 2 }],
    true,
  );
  assert.equal(stats.nTecnicos, 2);
  assert.equal(stats.sumProdutivas, 100);
  assert.equal(stats.sumRetornos, 2);
});

test("iat-resumo: média por técnico (tabela) vs ano e farol vs equipe", () => {
  const nowDez = new Date("2026-12-10T15:00:00Z");
  const out = bundleFromRanking(
    "2026-10",
    [
      {
        tecnico: "Ana",
        base: "CANOAS",
        produtivas: 100,
        improdutivas: 10,
        diasTrabalhados: 20,
      },
      {
        tecnico: "Bruno",
        base: "CANOAS",
        produtivas: 80,
        improdutivas: 20,
        diasTrabalhados: 20,
      },
    ],
    [
      { tecnico: "Ana", retornos: 4 },
      { tecnico: "Bruno", retornos: 8 },
    ],
    true,
  );
  const nov = bundleFromRanking(
    "2026-11",
    [
      {
        tecnico: "Ana",
        base: "CANOAS",
        produtivas: 120,
        improdutivas: 8,
        diasTrabalhados: 20,
      },
      {
        tecnico: "Bruno",
        base: "CANOAS",
        produtivas: 60,
        improdutivas: 30,
        diasTrabalhados: 20,
      },
    ],
    [
      { tecnico: "Ana", retornos: 2 },
      { tecnico: "Bruno", retornos: 10 },
    ],
    true,
  );
  const dez = bundleFromRanking(
    "2026-12",
    [
      {
        tecnico: "Ana",
        base: "CANOAS",
        produtivas: 40,
        improdutivas: 5,
        diasTrabalhados: 8,
      },
      {
        tecnico: "Bruno",
        base: "CANOAS",
        produtivas: 20,
        improdutivas: 15,
        diasTrabalhados: 8,
      },
      {
        tecnico: "Zero",
        base: "CANOAS",
        produtivas: 0,
        improdutivas: 0,
        diasTrabalhados: 0,
      },
    ],
    [],
    false, // sem retornos no mês → sem dados
  );

  const bundles: MesTechBundle[] = [out, nov, dez];
  assert.equal(mediaAnoDoTecnico("Ana", bundles, "produtivas", nowDez), 110); // (100+120)/2

  const rows = buildMediaPorTecnicoRows("2026-12", bundles, {
    mesParcial: true,
    now: nowDez,
  });
  assert.equal(rows.length, 2); // Zero fora
  assert.equal(rows[0].tecnico, "Ana"); // prod desc
  assert.equal(rows[0].produtivas.mes, 40);
  assert.equal(rows[0].produtivas.ano, 110);
  assert.equal(rows[0].produtivas.direcao, "parcial"); // queda diária
  assert.notEqual(rows[0].produtivas.nivel, "vermelho");
  assert.equal(rows[0].retornos.mes, null); // sem fonte
  assert.equal(rows[0].retornos.nivel, "sem_dados");

  const rowsNov = buildMediaPorTecnicoRows("2026-11", bundles, {
    mesParcial: false,
    now: nowDez,
  });
  assert.equal(rowsNov[0].tecnico, "Ana");
  assert.equal(rowsNov[0].produtivas.nivel, "verde"); // acima da média equipe
  assert.ok(rowsNov[1].produtivas.nivel === "vermelho" || rowsNov[1].produtivas.rotulo);
});
