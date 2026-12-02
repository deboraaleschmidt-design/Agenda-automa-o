import { redirect } from "next/navigation";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function HistoricoTecnicoRedirect({ searchParams }: Props) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  q.set("aba", "historico-tecnico");
  const mes = Array.isArray(sp.mes) ? sp.mes[0] : sp.mes;
  if (mes) q.set("mes", mes);
  redirect(`/iat?${q.toString()}`);
}
