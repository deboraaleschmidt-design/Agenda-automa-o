/**
 * Lista fixa de técnicos desligados (só nomes — editar aqui).
 * No Resumo, nos meses em que ainda têm produção, aparece a marca "desligado".
 */
export const IAT_DESLIGADOS: readonly string[] = [
  "MARCUS VINICIUS FRANZ DOS SANTOS",
  "DEIVISON LUIS ROSA DA SILVA",
  "GABRIEL OLIVEIRA DE OLIVEIRA",
];

function fold(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

const DESLIGADOS_SET = new Set(IAT_DESLIGADOS.map((n) => fold(n)));

export function isDesligado(nome: string): boolean {
  const k = fold(nome);
  if (!k) return false;
  if (DESLIGADOS_SET.has(k)) return true;
  for (const d of DESLIGADOS_SET) {
    if (k.includes(d) || d.includes(k)) return true;
  }
  return false;
}
