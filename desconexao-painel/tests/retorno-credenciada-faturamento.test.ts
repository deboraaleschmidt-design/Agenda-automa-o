import assert from "node:assert/strict";
import test from "node:test";
import {
  isDescontoRetornoCredenciada,
  priceIatOsList,
  semRetornoCredenciada,
  type LpuItem,
} from "../src/lib/lpu-parse";

const item = (codigo: string, descricao: string, preco: number): LpuItem => ({
  codigo,
  descricao,
  preco,
  situacao: "",
  foldDesc: descricao.toUpperCase(),
});

const LPU: LpuItem[] = [
  item("7,9", "DESCONTO – RETORNO DE CREDENCIADA INSTALACAO E SERVICOS", -81.66),
  item("13,1", "CHIP", 10),
];

test("identifica retorno de credenciada por TOA 69, LPU 7,9 ou descrição", () => {
  assert.ok(isDescontoRetornoCredenciada({ toaCode: 69 }));
  assert.ok(isDescontoRetornoCredenciada({ codigo: "7,9" }));
  assert.ok(isDescontoRetornoCredenciada({ codigo: "7.9" }));
  assert.ok(isDescontoRetornoCredenciada({ descricao: "Desconto – Retorno de Credenciada" }));
  assert.ok(!isDescontoRetornoCredenciada({ toaCode: 208, codigo: "13,1", descricao: "CHIP" }));
  assert.ok(!isDescontoRetornoCredenciada({ codigo: "7,91", descricao: "OUTRO" }));
});

test("dados: TOA 69 precificado sai da lista a faturar; demais permanecem (independe de posição)", () => {
  const priced = priceIatOsList(
    ["208 - CHIP", "69 - RETORNO CREDENCIADA", "208 - CHIP"],
    "CASA",
    LPU,
  );
  assert.equal(priced.length, 3);
  assert.equal(priced[1].preco, -81.66);
  const faturar = semRetornoCredenciada(priced);
  assert.equal(faturar.length, 2);
  assert.ok(faturar.every((l) => l.toaCode === 208));
});

test("dados: 6 retornos fora do subtotal (−489,96 não abate)", () => {
  const osRaw = Array.from({ length: 6 }, () => "69 - RETORNO CREDENCIADA");
  const priced = priceIatOsList(osRaw, "CASA", LPU);
  const soma = (ls: typeof priced) =>
    Math.round(ls.reduce((s, l) => s + (l.preco ?? 0), 0) * 100) / 100;
  assert.equal(soma(priced), -489.96);
  assert.equal(soma(semRetornoCredenciada(priced)), 0);
  assert.equal(Math.round((114251.97 + 489.96) * 100) / 100, 114741.93);
});
