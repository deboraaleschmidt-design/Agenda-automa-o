/**
 * Smoke Retornos · Ofensor (resumo) — pedido Debora 30/11.
 * Run: npx --yes tsx scripts/retornos-ofensor-smoke.ts
 */
import { google } from "googleapis";
import { ymMatchesPeriodo } from "../src/lib/periodo";
import {
  buildOfensorResumo,
  formatFechamentoLabel,
  mesOfRetorno,
  parseRetornosSheet,
  SEM_HISTORICO_PAI_LABEL,
} from "../src/lib/retornos-parse";

const fails: string[] = [];
function assert(cond: boolean, msg: string) {
  if (!cond) fails.push(msg);
  else console.log("OK", msg);
}

async function main() {
  // 1) Unit checks: formatFechamentoLabel
  assert(
    formatFechamentoLabel("516") === "516 — sem descrição na base",
    "bare numeric code -> explicit sem descrição na base",
  );
  assert(
    formatFechamentoLabel("516 - ") === "516 — sem descrição na base",
    "code with trailing dash -> explicit sem descrição na base",
  );
  assert(
    formatFechamentoLabel("—", "Cancelado no Sistema NETSMS") ===
      "Sem código — sem descrição na base (Cancelado no Sistema NETSMS)",
    "dash with motivo -> explicit sem descrição na base + motivo",
  );
  assert(
    formatFechamentoLabel("—") === "Sem código — sem descrição na base",
    "dash without motivo -> explicit sem descrição na base",
  );
  assert(
    formatFechamentoLabel("516 - T.T - TRAVADO") === "516 - T.T - TRAVADO",
    "normal code+description preserved",
  );

  // 2) Live read-only check on D-1 RETORNOS!A1:V
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_V2?.trim();
  if (!raw) {
    console.error("Missing GOOGLE_SERVICE_ACCOUNT_JSON_V2");
    process.exit(1);
  }
  const parsedCred = JSON.parse(raw);
  const auth = new google.auth.JWT({
    email: parsedCred.client_email,
    key: String(parsedCred.private_key).replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  const id =
    process.env.GOOGLE_SHEETS_D1_ID?.trim() ||
    "1u8Ng_a0Pu2eO2FfzJFGJ1bF4s6wldkkfMU7AoGAyUVM";

  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: id,
    ranges: ["RETORNOS!A1:V"],
    valueRenderOption: "FORMATTED_VALUE",
  });
  const rows = res.data.valueRanges?.[0]?.values || [];
  const ret = parseRetornosSheet(rows);
  const all = [...ret.com_historico, ...ret.sem_historico];

  assert(
    all.length === ret.resumo?.total_retornos,
    `TOTAL linhas (${all.length}) === resumo (${ret.resumo?.total_retornos})`,
  );
  assert(
    ret.sem_historico.length === ret.resumo?.sem_historico,
    `TOTAL sem_historico (${ret.sem_historico.length}) === resumo (${ret.resumo?.sem_historico})`,
  );

  const nov = all.filter((l) => {
    const ym = mesOfRetorno(l);
    return ym ? ymMatchesPeriodo(ym, "2026-11") : false;
  });
  assert(
    nov.length === ret.resumo?.nov,
    `NOV linhas (${nov.length}) === resumo NOV (${ret.resumo?.nov})`,
  );

  const ofNov = buildOfensorResumo(nov);
  const sum = (arr: Array<{ retornos: number }>) =>
    arr.reduce((a, b) => a + b.retornos, 0);

  assert(
    sum(ofNov.ofensor_fechamento) === nov.length,
    `NOV fechamento soma ${sum(ofNov.ofensor_fechamento)} === ${nov.length}`,
  );
  assert(
    sum(ofNov.ofensor_pai) === nov.length,
    `NOV pai soma ${sum(ofNov.ofensor_pai)} === ${nov.length}`,
  );
  assert(
    sum(ofNov.ofensor_atendeu) === nov.length,
    `NOV atendeu soma ${sum(ofNov.ofensor_atendeu)} === ${nov.length}`,
  );

  const checkClean = (
    name: string,
    items: Array<{ label: string; retornos: number }>,
  ) => {
    const hasOutros = items.some((x) => /^outros\s*\(/i.test(x.label));
    const hasBareNum = items.some((x) => /^\d+$/.test(x.label.trim()));
    const hasDash = items.some((x) => /^[-–—]+$/.test(x.label.trim()));
    const hasLeakedHdr = items.some((x) =>
      /atendidos\s*·\s*pai/i.test(x.label),
    );
    assert(!hasOutros, `${name}: sem agrupamento Outros`);
    assert(!hasBareNum, `${name}: sem números soltos`);
    assert(!hasDash, `${name}: sem traço vazio`);
    assert(!hasLeakedHdr, `${name}: sem cabeçalho vazado`);
  };

  checkClean("NOV fechamento", ofNov.ofensor_fechamento);
  checkClean("NOV pai", ofNov.ofensor_pai);
  checkClean("NOV atendeu", ofNov.ofensor_atendeu);
  checkClean("TOTAL fechamento", ret.ofensor_fechamento);
  checkClean("TOTAL pai", ret.ofensor_pai);
  checkClean("TOTAL atendeu", ret.ofensor_atendeu);

  const sergioAt = ofNov.ofensor_atendeu.find((x) =>
    x.label.includes("SERGIO"),
  );
  assert(
    sergioAt?.retornos === 15,
    `NOV atendeu SERGIO = 15 (got ${sergioAt?.retornos})`,
  );
  const semNovPai = ofNov.ofensor_pai.find(
    (x) => x.label === SEM_HISTORICO_PAI_LABEL,
  );
  assert(
    semNovPai?.retornos === 4,
    `NOV pai SEM HISTÓRICO = 4 (got ${semNovPai?.retornos})`,
  );

  if (fails.length) {
    console.error("FAIL:", fails);
    process.exit(1);
  }
  console.log("ALL OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
