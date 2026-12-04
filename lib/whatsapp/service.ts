// WhatsApp da barbearia no servidor: conexão, fila de envio e status.
// As mensagens do CRM entram como "pendente" e saem por aqui em lotes pequenos
// (limite de chamadas por requisição da Cloudflare e boas práticas anti-bloqueio).
import { env } from "cloudflare:workers";
import { and, asc, eq } from "drizzle-orm";
import type { getDb } from "../../db";
import { clients, crmMessages, whatsappConnections } from "../../db/schema";
import * as evo from "./evolution";
import { providerName, waSendAttachment, waSendText, waStatus } from "./provider";
import type { OutgoingAttachment, ZapiCredentials } from "./zapi";

type Db = ReturnType<typeof getDb>;
export const BATCH = 25;

export async function getConnection(db: Db, shopId: string) {
  const [row] = await db.select().from(whatsappConnections).where(eq(whatsappConnections.shopId, shopId)).limit(1);
  return row ?? null;
}

export const credentials = (row: { instanceId: string; token: string; clientToken: string }): ZapiCredentials =>
  ({ instanceId: row.instanceId, token: row.token, clientToken: row.clientToken });

/** Visão segura da conexão para o painel: sem tokens. */
export function publicConnection(row: Awaited<ReturnType<typeof getConnection>>) {
  if (!row) return null;
  return { provider: row.provider, instanceId: row.instanceId.slice(0, 6) + "…", status: row.status, phone: row.phone, lastError: row.lastError, connectedAt: row.connectedAt };
}

/** Confere no servidor de WhatsApp se o número está conectado e guarda o resultado. */
export async function refreshStatus(db: Db, shopId: string) {
  const row = await getConnection(db, shopId);
  if (!row) return null;
  const now = new Date().toISOString();
  try {
    const s = await waStatus(row);
    const next = s.connected ? "conectado" : row.status === "conectado" ? "desconectado" : "aguardando";
    await db.update(whatsappConnections).set({
      status: next, lastError: s.connected ? null : s.error ?? null, updatedAt: now,
      ...(s.phone ? { phone: s.phone } : {}),
      ...(s.connected && row.status !== "conectado" ? { connectedAt: now } : {}),
    }).where(eq(whatsappConnections.shopId, shopId));
    return next;
  } catch (e) {
    await db.update(whatsappConnections).set({ lastError: e instanceof Error ? e.message : `Erro ao falar com o ${providerName(row)}`, updatedAt: now }).where(eq(whatsappConnections.shopId, shopId));
    return row.status;
  }
}

type StoredAttachment =
  | { type: "image" | "video" | "audio" | "document"; url: string; name?: string; mime?: string }
  | { type: "location"; label: string; lat?: number; lng?: number };

/** Arquivo guardado no R2 vira base64 para o envio (o link do painel é privado). */
async function toOutgoing(raw: string | null, caption: string): Promise<OutgoingAttachment | null> {
  if (!raw) return null;
  const a = JSON.parse(raw) as StoredAttachment;
  if (a.type === "location") {
    if (typeof a.lat !== "number" || typeof a.lng !== "number") return null; // vai como texto com o endereço
    return { type: "location", title: a.label, address: a.label, latitude: a.lat, longitude: a.lng };
  }
  let dataUrl = a.url;
  const key = a.url.startsWith("/api/painel/arquivo?k=") ? decodeURIComponent(a.url.split("k=")[1]) : null;
  if (key) {
    const obj = await env.BUCKET?.get(key);
    if (!obj) throw new Error("Arquivo não encontrado para enviar.");
    const bytes = new Uint8Array(await obj.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    dataUrl = `data:${a.mime || obj.httpMetadata?.contentType || "application/octet-stream"};base64,${btoa(bin)}`;
  }
  if (a.type === "document") {
    const name = a.name || "arquivo";
    return { type: "document", data: dataUrl, fileName: name, extension: (name.split(".").pop() || "pdf").toLowerCase(), caption };
  }
  if (a.type === "image" || a.type === "video") return { type: a.type, data: dataUrl, caption };
  return { type: "audio", data: dataUrl };
}

/**
 * Envia as mensagens pendentes da barbearia pelo WhatsApp (as mais antigas primeiro).
 * Sem WhatsApp conectado, nada sai e elas continuam pendentes.
 */
export async function dispatchPending(db: Db, shopId: string, limit = BATCH) {
  const conn = await getConnection(db, shopId);
  if (!conn || conn.status !== "conectado") return { sent: 0, failed: 0 };
  const rows = await db.select({ msg: crmMessages, phone: clients.phone }).from(crmMessages)
    .innerJoin(clients, eq(clients.id, crmMessages.clientId))
    .where(and(eq(crmMessages.shopId, shopId), eq(crmMessages.status, "pendente")))
    .orderBy(asc(crmMessages.sentAt)).limit(limit);
  let sent = 0, failed = 0;
  for (const { msg, phone } of rows) {
    try {
      const att = await toOutgoing(msg.attachment, msg.body);
      const location = msg.attachment && !att ? (JSON.parse(msg.attachment) as { label?: string }).label : null;
      let id: string | null = null;
      if (att) id = (await waSendAttachment(conn, phone, att)).messageId;
      const text = att && att.type !== "audio" && att.type !== "location" ? "" : [msg.body, location ? `📍 ${location}` : ""].filter(Boolean).join("\n");
      if (text) id = (await waSendText(conn, phone, text)).messageId ?? id;
      await db.update(crmMessages).set({ status: "enviada", channel: "whatsapp", providerMessageId: id, deliveryError: null, sentAt: new Date().toISOString() }).where(eq(crmMessages.id, msg.id));
      sent++;
    } catch (e) {
      await db.update(crmMessages).set({ status: "erro", channel: "whatsapp", deliveryError: e instanceof Error ? e.message.slice(0, 300) : "Falha no envio" }).where(eq(crmMessages.id, msg.id));
      failed++;
    }
  }
  return { sent, failed };
}

/**
 * Liga a barbearia ao servidor de WhatsApp da Barbermark (Evolution API).
 * Cria a instância "bm-<id>" já com o webhook apontando para cá. Se ela já existir
 * no servidor (ex.: depois de desconectar), só reaponta o webhook.
 */
export async function connectEvolution(db: Db, shopId: string, origin: string) {
  const current = await getConnection(db, shopId);
  const webhookSecret = current?.webhookSecret ?? (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  const instance = `bm-${shopId}`;
  const hook = `${origin}/api/whatsapp/webhook?s=${webhookSecret}`;
  const c = evo.config();
  let token = current?.provider === "evolution" ? current.token : "";
  try {
    token = (await evo.createInstance(c, instance, hook)).hash ?? token;
  } catch (e) {
    // 403 = nome já em uso: a instância existe, só garante o webhook.
    if (!(e instanceof evo.EvolutionError) || (e.status !== 403 && e.status !== 409)) throw e;
    await evo.setWebhook(c, instance, hook);
  }
  const now = new Date().toISOString();
  const values = { provider: "evolution", instanceId: instance, token, clientToken: "", status: "aguardando", lastError: null, updatedAt: now };
  if (current) await db.update(whatsappConnections).set(values).where(eq(whatsappConnections.shopId, shopId));
  else await db.insert(whatsappConnections).values({ shopId, webhookSecret, ...values });
  return getConnection(db, shopId);
}
