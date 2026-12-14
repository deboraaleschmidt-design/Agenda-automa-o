/**
 * Resolução da URL do Postgres e helpers de conexão.
 * Preferência: EXTERNAL_DATABASE_URL (ex.: Neon) → DATABASE_URL (plataforma).
 * Sem fallback hardcoded de host/credencial.
 */

export type DbEnv = {
  EXTERNAL_DATABASE_URL?: string;
  DATABASE_URL?: string;
  DATABASE_URL_UNPOOLED?: string;
};

export function resolveDatabaseUrl(env: DbEnv = process.env): string {
  const external = env.EXTERNAL_DATABASE_URL?.trim() ?? "";
  if (external) return external;
  return env.DATABASE_URL?.trim() ?? "";
}

/**
 * Host sem "-pooler" para DDL / advisory lock (Neon transaction pooler).
 * Não altera user/senha/path; só o hostname quando contém "-pooler.".
 */
export function toUnpooledConnectionString(url: string): string {
  const raw = url.trim();
  if (!raw) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.includes("-pooler.")) {
      u.hostname = u.hostname.replace("-pooler.", ".");
    }
    return u.toString();
  } catch {
    return raw.replace(/-pooler\./g, ".");
  }
}

/** URL usada em migrações: UNPOOLED explícito, senão deriva do escolhido. */
export function resolveMigrationUrl(env: DbEnv = process.env): string {
  const unpooled = env.DATABASE_URL_UNPOOLED?.trim() ?? "";
  if (unpooled) return unpooled;
  const chosen = resolveDatabaseUrl(env);
  return chosen ? toUnpooledConnectionString(chosen) : "";
}

/**
 * Opções SSL para `pg` sem embutir segredo na query string.
 * Exige TLS quando EXTERNAL_DATABASE_URL (Neon) está em uso ou o host é neon.tech.
 * Com só DATABASE_URL da plataforma, deixa o `pg`/URL decidirem (comportamento anterior).
 */
export function pgSslOptions(
  env: DbEnv = process.env,
): { rejectUnauthorized: boolean } | undefined {
  const external = env.EXTERNAL_DATABASE_URL?.trim() ?? "";
  const chosen = resolveDatabaseUrl(env);
  if (external || /neon\.tech/i.test(chosen)) {
    return { rejectUnauthorized: true };
  }
  return undefined;
}
