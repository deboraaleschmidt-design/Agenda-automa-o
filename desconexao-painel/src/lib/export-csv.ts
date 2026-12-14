/** Exportação cliente da visão tratada (CSV). Sem credenciais; só o que já está na tela. */
import { semRetornoCredenciada } from "./lpu-parse";

function esc(cell: unknown): string {
  const s = String(cell ?? "");
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function rowsToCsv(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(esc).join(","),
    ...rows.map((r) => r.map(esc).join(",")),
  ];
  return lines.join("\n");
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export type FinanceiroCsvLinha = {
  segmento: "desconexao" | "iat" | "neutra";
  codigo: string;
  descricao: string;
  quantidade: number;
  preco_unitario: number | null;
  valor: number | null;
  sem_preco: boolean;
};

const SEGMENTO_ORDEM: FinanceiroCsvLinha["segmento"][] = [
  "desconexao",
  "iat",
  "neutra",
];

const SEGMENTO_LABEL: Record<FinanceiroCsvLinha["segmento"], string> = {
  desconexao: "DESCONEXÃO",
  iat: "IAT",
  neutra: "NEUTRA",
};

const FINANCEIRO_HEADERS = [
  "Segmento",
  "Código LPU",
  "Descrição",
  "Quantidade",
  "Preço unitário",
  "Valor",
];

function escBr(cell: string): string {
  if (/[";\n\r]/.test(cell)) return `"${cell.replace(/"/g, '""')}"`;
  return cell;
}

/** Texto que começa com = + - @ (ou controle) vira texto literal no Excel. */
function textoSeguro(v: unknown): string {
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

export function numeroBr(n: number): string {
  const v = cents(n);
  const s = (Object.is(v, -0) ? 0 : v).toFixed(2);
  return s.replace(".", ",");
}

function inteiroBr(n: number): string {
  return String(Math.round(n));
}

/**
 * CSV do Financeiro para Excel pt-BR: separador `;`, decimais com vírgula,
 * sem R$ e sem milhar, quebras `\r\n`. O BOM UTF-8 é adicionado por `downloadCsv`.
 * Subtotal por segmento (soma = tela, incl. descontos negativos); `Total geral`
 * só quando `totalGeral` é verdadeiro (setor TODOS).
 */
export function financeiroToCsv(
  todasLinhas: FinanceiroCsvLinha[],
  opts: { totalGeral?: boolean } = {},
): string {
  const linhas = semRetornoCredenciada(todasLinhas);
  const out: string[] = [FINANCEIRO_HEADERS.map(escBr).join(";")];
  let totQtd = 0;
  let totValor = 0;
  let blocos = 0;
  for (const seg of SEGMENTO_ORDEM) {
    const bloco = linhas.filter((l) => l.segmento === seg);
    if (bloco.length === 0) continue;
    blocos += 1;
    let subQtd = 0;
    let subValor = 0;
    for (const l of bloco) {
      const semPreco = l.sem_preco || l.valor == null || l.preco_unitario == null;
      subQtd += l.quantidade;
      if (!semPreco) subValor += l.valor as number;
      out.push(
        [
          SEGMENTO_LABEL[seg],
          textoSeguro(l.codigo),
          textoSeguro(l.descricao),
          inteiroBr(l.quantidade),
          semPreco ? "sem preço" : numeroBr(l.preco_unitario as number),
          semPreco ? "sem preço" : numeroBr(l.valor as number),
        ]
          .map(escBr)
          .join(";"),
      );
    }
    subValor = cents(subValor);
    totQtd += subQtd;
    totValor += subValor;
    out.push(
      [
        `Subtotal ${SEGMENTO_LABEL[seg]}`,
        "",
        "",
        inteiroBr(subQtd),
        "",
        numeroBr(subValor),
      ]
        .map(escBr)
        .join(";"),
    );
  }
  if (opts.totalGeral && blocos > 0) {
    out.push(
      ["Total geral", "", "", inteiroBr(totQtd), "", numeroBr(totValor)]
        .map(escBr)
        .join(";"),
    );
  }
  return out.join("\r\n") + "\r\n";
}
