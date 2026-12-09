"use client";

export type IatAba =
  | "resumo"
  | "producao"
  | "retornos"
  | "pgm"
  | "historico-tecnico";
export type NeutraAba = "producao" | "pgm";

type Props =
  | {
      tema: "iat";
      abaAtiva: IatAba;
      onSelect: (aba: IatAba) => void;
    }
  | {
      tema: "neutra";
      abaAtiva: NeutraAba;
      onSelect: (aba: NeutraAba) => void;
    };

const IAT_ABAS: Array<{ id: IatAba; label: string }> = [
  { id: "resumo", label: "Resumo" },
  { id: "producao", label: "Produção" },
  { id: "retornos", label: "Retornos" },
  { id: "pgm", label: "PGM IAT (Pagamento PJ)" },
  { id: "historico-tecnico", label: "Histórico Técnico" },
];

const NEUTRA_ABAS: Array<{ id: NeutraAba; label: string }> = [
  { id: "producao", label: "Produção" },
  { id: "pgm", label: "PGM NEUTRA (Pagamento PJ)" },
];

export default function TemaSubNav(props: Props) {
  const items = props.tema === "iat" ? IAT_ABAS : NEUTRA_ABAS;
  const label = props.tema === "iat" ? "IAT" : "Neutra";

  return (
    <nav className="tema-subnav" aria-label={`Sub-visões de ${label}`}>
      <span className="tema-subnav-label">{label}</span>
      {items.map((item) => {
        const active = props.abaAtiva === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`mes-visao-btn${active ? " is-active" : ""}`}
            aria-pressed={active}
            onClick={() => {
              if (props.tema === "iat") {
                props.onSelect(item.id as IatAba);
              } else {
                props.onSelect(item.id as NeutraAba);
              }
            }}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
