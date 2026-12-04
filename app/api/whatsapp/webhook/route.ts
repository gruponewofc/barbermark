// Webhook do WhatsApp: mensagens que os clientes mandam para o WhatsApp da barbearia.
// Vem do servidor da Barbermark (Evolution API) ou da Z-API, conforme a conexão.
// O endereço tem um segredo (?s=) que só o servidor daquela barbearia conhece.
import { env } from "cloudflare:workers";
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../../../db";
import { appointments, barbershops, clients, crmMessages, whatsappConnections } from "../../../../db/schema";
import { applyReply, sendManual, uuid } from "../../../../lib/crm/store";
import { localPhone, parseEvolution, parseZapiReceived, replyIntent, samePhone, type Inbound } from "../../../../lib/whatsapp/inbound";

const ANSWER = {
  confirmar: "Fechado, horário confirmado ✅ Te esperamos!",
  cancelar: "Tudo bem, cancelamos seu horário. Quer marcar outro dia? É só responder aqui.",
  parar: "Pronto, você não recebe mais mensagens automáticas. Para marcar horário, é só chamar aqui.",
};

/** Guarda a mídia no R2 da barbearia (os links da Z-API expiram; o Evolution manda em base64). */
async function keep(shopId: string, url: string, name: string, mime: string) {
  const inline = url.startsWith("data:");
  if (!env.BUCKET) return inline ? "" : url;
  try {
    let content: ReadableStream | Uint8Array;
    if (inline) content = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (ch) => ch.charCodeAt(0));
    else {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok || !res.body) return url;
      content = res.body;
    }
    const key = `${shopId}/wa-${uuid()}-${name.replace(/[^\w.-]+/g, "_").slice(-60)}`;
    await env.BUCKET.put(key, content, { httpMetadata: { contentType: mime } });
    return `/api/painel/arquivo?k=${encodeURIComponent(key)}`;
  } catch {
    return inline ? "" : url;
  }
}

export async function POST(req: Request) {
  const secret = new URL(req.url).searchParams.get("s") ?? "";
  if (secret.length < 20) return new Response("Não encontrado.", { status: 404 });
  const db = getDb();
  const [conn] = await db.select().from(whatsappConnections).where(eq(whatsappConnections.webhookSecret, secret)).limit(1);
  if (!conn) return new Response("Não encontrado.", { status: 404 });
  const body = await req.json().catch(() => null);
  let msg: Inbound | null;
  if (conn.provider === "evolution") {
    const ev = parseEvolution(body);
    if (ev?.kind === "connection") {
      // O celular conectou (leu o QR code) ou caiu: o painel mostra na hora.
      const now = new Date().toISOString();
      const status = ev.state === "open" ? "conectado" : ev.state === "close" && conn.status === "conectado" ? "desconectado" : conn.status;
      await db.update(whatsappConnections).set({
        status, updatedAt: now, ...(ev.phone ? { phone: ev.phone } : {}),
        ...(status === "conectado" ? { lastError: null, ...(conn.status !== "conectado" ? { connectedAt: now } : {}) } : {}),
      }).where(eq(whatsappConnections.shopId, conn.shopId));
      return Response.json({ ok: true });
    }
    msg = ev?.kind === "message" ? ev.msg : null;
  } else msg = parseZapiReceived(body);
  // Sempre 200 para o servidor não ficar reenviando o que não é conversa com cliente.
  if (!msg) return Response.json({ ok: true, ignored: true });
  const shopId = conn.shopId;
  const [shop] = await db.select().from(barbershops).where(eq(barbershops.id, shopId)).limit(1);
  if (!shop) return Response.json({ ok: true, ignored: true });

  // Acha o cliente pelo número; se for a primeira conversa, cria o cadastro.
  const all = await db.select().from(clients).where(eq(clients.shopId, shopId));
  let client = all.find((c) => samePhone(c.phone, msg.phone));
  if (!client) {
    const id = uuid();
    await db.insert(clients).values({ id, shopId, name: msg.name || `WhatsApp ${localPhone(msg.phone)}`, phone: localPhone(msg.phone), consent: false, createdAt: msg.at });
    client = (await db.select().from(clients).where(eq(clients.id, id)).limit(1))[0];
  }

  let attachment: string | null = null;
  if (msg.attachment) {
    if (msg.attachment.type === "location") attachment = JSON.stringify(msg.attachment);
    else {
      const a = msg.attachment;
      const name = a.name ?? `${a.type}.${a.mime.split("/")[1]?.split(";")[0] ?? "bin"}`;
      const url = await keep(shopId, a.url, name, a.mime);
      attachment = url ? JSON.stringify({ type: a.type, url, name, size: 0, mime: a.mime }) : null;
    }
  }
  const inserted = await db.insert(crmMessages).values({
    id: uuid(), shopId, clientId: client.id, kind: "cliente", dedupeKey: `wa:${msg.messageId}`, body: msg.text || (msg.attachment && !attachment ? "📎 Arquivo" : ""), attachment,
    channel: "whatsapp", status: "recebida", sentAt: msg.at, providerMessageId: msg.messageId,
  }).onConflictDoNothing().returning({ id: crmMessages.id });
  if (!inserted.length) return Response.json({ ok: true, duplicate: true });

  // "Sim" confirma, "Não" cancela e "Parar" tira das mensagens automáticas.
  const intent = msg.attachment ? null : replyIntent(msg.text);
  if (intent) {
    const pending = await db.select({ id: crmMessages.id, appointmentId: crmMessages.appointmentId }).from(crmMessages)
      .where(and(eq(crmMessages.shopId, shopId), eq(crmMessages.clientId, client.id), isNull(crmMessages.reply), inArray(crmMessages.kind, ["lembrete", "automacao", "manual", "espera", "cobranca", "retorno", "campanha", "aniversario"]),
        intent === "parar" ? isNotNull(crmMessages.id) : isNotNull(crmMessages.appointmentId)))
      .orderBy(desc(crmMessages.sentAt)).limit(1);
    const target = pending[0];
    let canAct = intent === "parar" && !!target;
    if (target?.appointmentId && intent !== "parar") {
      const [a] = await db.select().from(appointments).where(eq(appointments.id, target.appointmentId)).limit(1);
      canAct = !!a && ["agendado", "confirmado"].includes(a.status) && Date.parse(a.startsAt) > Date.now();
    }
    if (target && canAct) {
      await applyReply(db, shopId, target.id, intent);
      await db.update(crmMessages).set({ replyText: "whatsapp" }).where(eq(crmMessages.id, target.id));
      await sendManual(db, shopId, client.id, ANSWER[intent]);
    }
  }
  return Response.json({ ok: true });
}
