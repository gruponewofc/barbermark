// Limite de tentativas guardado no D1 (funciona em todos os servidores da Cloudflare ao mesmo tempo).
import { and, count, eq, gt, lt } from "drizzle-orm";
import type { getDb } from "../../db";
import { rateHits } from "../../db/schema";
import { AuthError } from "./http";
import { sha256 } from "./crypto";

type Db = ReturnType<typeof getDb>;

/** IP de quem fez o pedido (a Cloudflare preenche e o visitante não consegue trocar). */
export const clientIp = (req: Request) => req.headers.get("cf-connecting-ip") ?? "local";

/**
 * Conta mais uma tentativa e recusa (429) se passar de `max` na janela.
 * O nome do balde vira hash: nem e-mail nem IP ficam guardados em texto.
 */
export async function hit(db: Db, bucket: string, max: number, windowMs: number, message = "Muitas tentativas. Espere alguns minutos e tente de novo.") {
  const key = await sha256(bucket);
  const now = Date.now();
  const [row] = await db.select({ n: count() }).from(rateHits).where(and(eq(rateHits.bucket, key), gt(rateHits.at, now - windowMs)));
  if ((row?.n ?? 0) >= max) throw new AuthError(message, 429);
  await db.insert(rateHits).values({ id: crypto.randomUUID(), bucket: key, at: now });
  // Faxina de vez em quando (1 em 50 pedidos): apaga o que tem mais de 1 dia.
  if (Math.random() < 0.02) await db.delete(rateHits).where(lt(rateHits.at, now - 86_400_000)).catch(() => undefined);
}

/** Já passou do limite? (sem contar uma nova tentativa) */
export async function blocked(db: Db, bucket: string, max: number, windowMs: number) {
  const key = await sha256(bucket);
  const [row] = await db.select({ n: count() }).from(rateHits).where(and(eq(rateHits.bucket, key), gt(rateHits.at, Date.now() - windowMs)));
  return (row?.n ?? 0) >= max;
}

/** Compara segredos sem vazar pelo tempo de resposta quantos caracteres batem. */
export function sameSecret(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
