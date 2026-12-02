export type PainelKpis = {
  recolhidos: number;
  entregues: number;
  em_processo: number;
  pct_entregue: number;
  /**
   * cabecalho = células A4/I4/Q4/% do PAINEL (TOTAL);
   * mes = recolhas oficiais do PAINEL + entregues/processo da Respostas no mês.
   */
  escopo: "cabecalho" | "mes";
  /** Fonte dos cards secundários no mês (quando não há célula de cabeçalho). */
  fonte_mes?: "respostas" | "painel" | "none";
};

export type GradeColuna = {
  nome: string;
  codigo: string;
};

export type RankingTecnico = {
  nome: string;
  codigo: string;
  volume: number;
};

export type PainelPayload = {
  empresa: { id: string; nome_publico: string };
  setor: string;
  mes: string;
  atualizado_em: string;
  fonte: "sheets" | "fixture";
  status: "ok" | "aguardando_credencial_sheets";
  mensagem?: string;
  /** Linha "Atualizado · …" do PAINEL. */
  painel_atualizado?: string;
  /** Ex.: seriais duplicados desconsiderados. */
  nota_auditoria?: string;
  kpis: PainelKpis;
  grade_tecnicos: {
    colunas: GradeColuna[];
    /** rows: [dayNumber, ...counts per column] */
    dias: number[][];
    /** Cabeçalho de dias da semana alinhado com `dias` (quando mês concreto). */
    dias_semana?: string[];
    /** TOT por técnico (coluna TOT da grade PAINEL, se houver). */
    totais: number[];
    fonte_grade?: "painel" | "respostas" | "fechado" | "none";
  };
  meses_disponiveis?: string[];
  fonte_planilha?: "trabalho" | "fechado";
  fechado_link?: string | null;
  fechado_nome?: string | null;
  ranking_tecnicos: RankingTecnico[];
  por_cidade_mes: Array<{
    cidade: string;
    meses: Record<string, number>;
    total: number;
  }>;
  evolucao_mensal: Array<{ mes: string; recolhas: number }>;
  /** Contagens do bloco TOTAL POR TIPO DE SERVIÇO no PAINEL. */
  por_tipo_servico: Array<{ tipo: string; quantidade: number }>;
  tipos_total?: number;
  a_pagar: Array<{
    tecnico: string;
    codigo: string;
    volume: number;
    tarifa: number;
    valor: number;
  }>;
};

export const SETOR_DESCONEXAO = "desconexao";
export const SETOR_IAT = "iat";
export const SETOR_NEUTRA = "neutra";
export const SETOR_FINANCEIRO = "financeiro";
export const EMPRESA_SEED_ID = "11111111-1111-4111-8111-111111111111";
export const NOME_PUBLICO = "T.ESTRATÉGICO";
export const SPREADSHEET_ID =
  process.env.GOOGLE_SHEETS_ID?.trim() ||
  "1vpdyJ2zalgu913_XRP-vtUaJXpSsrSpdydWAbFZOeWU";
/** D-1 (IAT). Prefer secret GOOGLE_SHEETS_D1_ID; fallback = ID canônico do briefing. */
export const SPREADSHEET_D1_ID =
  process.env.GOOGLE_SHEETS_D1_ID?.trim() ||
  "1u8Ng_a0Pu2eO2FfzJFGJ1bF4s6wldkkfMU7AoGAyUVM";
/**
 * Planilha Neutra (abas BASE NEUTRA / EQUIPE NEUTRA).
 * Só via env — GOOGLE_SHEETS_NEUTRA_ID ou, se ausente, GOOGLE_SHEETS_D1_ID.
 * Sem id hardcoded.
 */
export const SPREADSHEET_NEUTRA_ID =
  process.env.GOOGLE_SHEETS_NEUTRA_ID?.trim() ||
  process.env.GOOGLE_SHEETS_D1_ID?.trim() ||
  SPREADSHEET_D1_ID ||
  "";
/** LPU GERAL TCI — preços oficiais (só leitura). */
export const SPREADSHEET_LPU_ID =
  process.env.GOOGLE_SHEETS_LPU_ID?.trim() ||
  "16JYdGm7WraN8AtjqGcpE-bE2eXyfRhrixujZY_JYEPc";

export const TECH_LABELS: Record<string, string> = {
  Z698465: "Guilherme Santos Becker",
  Z698466: "Alexandre de Jesus Fraga",
  SMA: "Valter Becker",
  TCI: "TCI",
};

/** Salário CLT provisório (único configurável) — OPEX 17/11. */
export const CLT_SALARIO_PROVISORIO = 3245.67;
/**
 * PJ R$ / unidade produtiva (único configurável).
 * Neutra = atividade produtiva (SA OK); IAT = OS produtiva (baixa 409), não por tarefa.
 */
export const PJ_RATE_ATIVIDADE = 90;

export const MONTH_KEYS = [
  "JAN",
  "FEV",
  "MAR",
  "ABR",
  "MAI",
  "JUN",
  "JUL",
  "AGO",
  "SET",
  "OUT",
  "NOV",
  "DEZ",
] as const;
