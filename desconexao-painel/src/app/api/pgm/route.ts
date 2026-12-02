import { requirePainelToken } from "../../../lib/auth";
import { cacheGet, cacheSet, CACHE_TTL_MS } from "../../../lib/memory-cache";
import { normalizeMesParam } from "../../../lib/periodo";
import type { PgmPayload, PgmTema } from "../../../lib/pgm-parse";
import { syncPgm } from "../../../lib/pgm-sync";
import { clientKey, rateLimit } from "../../../lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = requirePainelToken(request);
  if (denied) return denied;

  const url = new URL(request.url);
  const temaRaw = (url.searchParams.get("tema") || "iat").trim().toLowerCase();
  const tema: PgmTema = temaRaw === "neutra" ? "neutra" : "iat";
  const mesRaw = url.searchParams.get("mes")?.trim() || "ATUAL";
  const mes = normalizeMesParam(mesRaw);
  const refresh = url.searchParams.get("refresh") === "1";
  const cacheKey = `pgm:${tema}:${mes}`;

  if (!refresh) {
    const cached = cacheGet<PgmPayload>(cacheKey);
    if (cached) return Response.json(cached);
  } else {
    const limited = rateLimit(
      `pgmsync:${clientKey(request)}`,
      12,
      5 * 60 * 1000,
    );
    if (limited) return limited;
  }

  const payload = await syncPgm(tema, mes, refresh);
  if (payload.fonte === "sheets" && payload.status === "ok") {
    cacheSet(cacheKey, payload, CACHE_TTL_MS);
  }
  return Response.json(payload);
}
