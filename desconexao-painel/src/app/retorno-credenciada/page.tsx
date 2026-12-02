import { redirect } from "next/navigation";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function RetornoCredenciadaRedirect({ searchParams }: Props) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  q.set("aba", "retornos");
  const mes = Array.isArray(sp.mes) ? sp.mes[0] : sp.mes;
  if (mes) q.set("mes", mes);
  redirect(`/iat?${q.toString()}`);
}
