// Gateway de cartão guardado por barbearia (Asaas). A chave nunca vai para o navegador.
import { eq } from "drizzle-orm";
import type { getDb } from "../../db";
import { paymentGateways } from "../../db/schema";
import type { AsaasConfig, AsaasEnv } from "./asaas";

type Db = ReturnType<typeof getDb>;

export async function getGateway(db: Db, shopId: string) {
  const [row] = await db.select().from(paymentGateways).where(eq(paymentGateways.shopId, shopId)).limit(1);
  return row ?? null;
}

export const gatewayConfig = (row: { apiKey: string; env: string }): AsaasConfig => ({ apiKey: row.apiKey, env: row.env as AsaasEnv });

/** O que o painel pode ver: sem a chave. */
export function publicGateway(row: Awaited<ReturnType<typeof getGateway>>) {
  if (!row) return null;
  return { provider: row.provider, env: row.env, webhookOk: row.webhookOk, lastError: row.lastError, keyEnd: row.apiKey.slice(-4) };
}
