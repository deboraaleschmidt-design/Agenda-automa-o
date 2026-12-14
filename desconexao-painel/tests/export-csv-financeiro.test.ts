import assert from "node:assert/strict";
import test from "node:test";
import {
  financeiroToCsv,
  numeroBr,
  rowsToCsv,
  type FinanceiroCsvLinha,
} from "../src/lib/export-csv";

const L = (p: Partial<FinanceiroCsvLinha>): FinanceiroCsvLinha => ({
  segmento: "iat",
  codigo: "1,1",
  descricao: "Serviço",
  quantidade: 1,
  preco_unitario: 10,
  valor: 10,
  sem_preco: false,
  ...p,
});

test("financeiro csv: cabeçalho, ; , vírgula decimal, \\r\\n e sem R$/milhar", () => {
  const csv = financeiroToCsv([
    L({ codigo: "7,1", descricao: "Ponto", quantidade: 3, preco_unitario: 50.11, valor: 150.33 }),
    L({ codigo: "9,9", descricao: "Grande", quantidade: 1, preco_unitario: 114251.97, valor: 114251.97 }),
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "Segmento;Código LPU;Descrição;Quantidade;Preço unitário;Valor");
  assert.equal(lines[1], "IAT;7,1;Ponto;3;50,11;150,33");
  assert.equal(lines[2], "IAT;9,9;Grande;1;114251,97;114251,97");
  assert.equal(lines[3], "Subtotal IAT;;;4;;114402,30");
  assert.equal(lines[4], "");
  assert.ok(!csv.includes("R$"));
  assert.ok(!/(?<!\r)\n/.test(csv));
  assert.ok(!csv.includes("sem_preco"));
});

test("financeiro csv: segmento em maiúsculas, nunca Claro", () => {
  const csv = financeiroToCsv([
    L({ segmento: "desconexao" }),
    L({ segmento: "iat" }),
    L({ segmento: "neutra" }),
  ]);
  assert.match(csv, /^DESCONEXÃO;/m);
  assert.match(csv, /^IAT;/m);
  assert.match(csv, /^NEUTRA;/m);
  assert.ok(!/claro/i.test(csv));
});

test("financeiro csv: sem preço em preço e valor; fora do subtotal de valor, dentro da quantidade", () => {
  const csv = financeiroToCsv([
    L({ quantidade: 2, preco_unitario: 5, valor: 10 }),
    L({ codigo: "X", quantidade: 4, preco_unitario: null, valor: null, sem_preco: true }),
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[2], "IAT;X;Serviço;4;sem preço;sem preço");
  assert.equal(lines[3], "Subtotal IAT;;;6;;10,00");
});

test("financeiro csv: desconto negativo entra no subtotal e segue numérico", () => {
  const csv = financeiroToCsv([
    L({ quantidade: 10, preco_unitario: 100, valor: 1000 }),
    L({
      codigo: "9,1",
      descricao: "DESCONTO PROMOCIONAL",
      quantidade: 2,
      preco_unitario: -244.98,
      valor: -489.96,
    }),
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[2], "IAT;9,1;DESCONTO PROMOCIONAL;2;-244,98;-489,96");
  assert.equal(lines[3], "Subtotal IAT;;;12;;510,04");
});

test("financeiro csv: subtotal por bloco e Total geral só com totalGeral", () => {
  const linhas = [
    L({ segmento: "neutra", quantidade: 2, valor: 20, preco_unitario: 10 }),
    L({ segmento: "desconexao", quantidade: 1, valor: 30.5, preco_unitario: 30.5 }),
    L({ segmento: "iat", quantidade: 1, valor: -0.5, preco_unitario: -0.5 }),
  ];
  const todos = financeiroToCsv(linhas, { totalGeral: true }).split("\r\n");
  assert.deepEqual(
    todos.filter((l) => /^(Subtotal|Total)/.test(l)),
    [
      "Subtotal DESCONEXÃO;;;1;;30,50",
      "Subtotal IAT;;;1;;-0,50",
      "Subtotal NEUTRA;;;2;;20,00",
      "Total geral;;;4;;50,00",
    ],
  );
  const so = financeiroToCsv(linhas);
  assert.ok(!so.includes("Total geral"));
});

test("financeiro csv: neutraliza fórmulas em texto, números continuam numéricos", () => {
  const csv = financeiroToCsv([
    L({ codigo: "=1+1", descricao: "@cmd", quantidade: 1, preco_unitario: -3.5, valor: -3.5 }),
    L({ codigo: "-5", descricao: "+x", preco_unitario: 1, valor: 1 }),
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[1], "IAT;'=1+1;'@cmd;1;-3,50;-3,50");
  assert.equal(lines[2], "IAT;'-5;'+x;1;1,00;1,00");
});

test("financeiro csv: aspas e ; em texto são escapados; vazio só cabeçalho", () => {
  const csv = financeiroToCsv([L({ descricao: 'A; "B"' })]);
  assert.equal(csv.split("\r\n")[1], 'IAT;1,1;"A; ""B""";1;10,00;10,00');
  assert.equal(
    financeiroToCsv([], { totalGeral: true }),
    "Segmento;Código LPU;Descrição;Quantidade;Preço unitário;Valor\r\n",
  );
});

test("numeroBr: arredonda a centavos, sem -0,00", () => {
  assert.equal(numeroBr(50.11), "50,11");
  assert.equal(numeroBr(-489.96), "-489,96");
  assert.equal(numeroBr(0.1 + 0.2), "0,30");
  assert.equal(numeroBr(-0.001), "0,00");
});

test("rowsToCsv (Retornos) permanece com vírgula e \\n", () => {
  assert.equal(rowsToCsv(["a", "b"], [["x,y", 1.5]]), 'a,b\n"x,y",1.5');
});

test("financeiro csv: retorno de credenciada (7,9) fica fora das linhas, subtotal e Total geral", () => {
  const linhas = [
    L({ quantidade: 1, preco_unitario: 114741.93, valor: 114741.93 }),
    L({
      codigo: "7,9",
      descricao: "DESCONTO – RETORNO DE CREDENCIADA INSTALACAO E SERVICOS",
      quantidade: 6,
      preco_unitario: -81.66,
      valor: -489.96,
    }),
  ];
  const csv = financeiroToCsv(linhas, { totalGeral: true });
  assert.ok(!/RETORNO DE CREDENCIADA/i.test(csv));
  assert.ok(!csv.includes("7,9;"));
  const lines = csv.split("\r\n");
  assert.equal(lines[2], "Subtotal IAT;;;1;;114741,93");
  assert.equal(lines[3], "Total geral;;;1;;114741,93");
});

test("financeiro csv: só retorno de credenciada → segmento sem bloco", () => {
  const csv = financeiroToCsv([
    L({ codigo: "7,9", descricao: "retorno de credenciada", quantidade: 1, preco_unitario: -81.66, valor: -81.66 }),
  ]);
  assert.equal(csv, "Segmento;Código LPU;Descrição;Quantidade;Preço unitário;Valor\r\n");
});
