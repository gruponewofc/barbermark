// Webhook do Asaas: o cartão do cliente foi aprovado (ou venceu, ou foi estornado).
// Autenticação: segredo na URL + cabeçalho asaas-access-token iguais ao token salvo.
import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { charges, clients, paymentGateways, plans, subscriptions } from "../../../../db/schema";
import { addMonth } from "../../../../lib/crm/access";
import { receiptMessage, renewAfterPayment } from "../../../../lib/crm/billing";
import { canContact } from "../../../../lib/crm/engine";
import { sendManual, uuid } from "../../../../lib/crm/store";
import { parseAsaasWebhook } from "../../../../lib/payments/asaas";
import { sameSecret } from "../../../../lib/auth/limit";

export async function POST(req: Request) {
  const secret = new URL(req.url).searchParams.get("s") ?? "";
  const header = req.headers.get("asaas-access-token") ?? "";
  if (secret.length < 32 || !sameSecret(header, secret)) return new Response("Não autorizado.", { status: 401 });
  const db = getDb();
  const [gw] = await db.select().from(paymentGateways).where(eq(paymentGateways.webhookToken, secret)).limit(1);
  if (!gw) return new Response("Não autorizado.", { status: 401 });
  const ev = parseAsaasWebhook(await req.json().catch(() => null));
  // Sempre 200 no que não interessa, para o Asaas não pausar a fila de avisos.
  if (!ev?.subscriptionId) return Response.json({ ok: true, ignored: true });
  const shopId = gw.shopId;
  const [sub] = await db.select().from(subscriptions).where(and(eq(subscriptions.shopId, shopId), eq(subscriptions.gatewaySubId, ev.subscriptionId))).limit(1);
  if (!sub) return Response.json({ ok: true, ignored: true });
  const now = new Date();
  const nowIso = now.toISOString();
  const [existing] = await db.select().from(charges).where(and(eq(charges.shopId, shopId), eq(charges.providerId, ev.paymentId))).limit(1);

  if (ev.kind === "pago") {
    if (existing?.status === "pago") return Response.json({ ok: true, duplicate: true });
    const [[plan], [client]] = await Promise.all([
      db.select().from(plans).where(eq(plans.id, sub.planId)).limit(1),
      db.select().from(clients).where(eq(clients.id, sub.clientId)).limit(1),
    ]);
    const until = renewAfterPayment(sub, now.getTime(), addMonth);
    const paidAt = ev.paidAt ? new Date(`${ev.paidAt.slice(0, 10)}T12:00:00-03:00`).toISOString() : nowIso;
    await db.batch([
      db.update(subscriptions).set({ renewsAt: until, lastPaidAt: paidAt, payUrl: null, status: "ativo" }).where(eq(subscriptions.id, sub.id)),
      existing
        ? db.update(charges).set({ status: "pago", paidAt, method: "cartao_online" }).where(eq(charges.id, existing.id))
        : db.insert(charges).values({ id: uuid(), shopId, clientId: sub.clientId, subscriptionId: sub.id, amountCents: ev.valueCents, description: `${plan?.name ?? "Plano"} · cartão`,
          status: "pago", dueAt: sub.renewsAt, paidAt, provider: "asaas", providerId: ev.paymentId, method: "cartao_online", payUrl: ev.invoiceUrl, createdAt: nowIso }),
    ]);
    if (plan && client && canContact(client)) await sendManual(db, shopId, client.id, receiptMessage(client.name.split(" ")[0], plan.name, ev.valueCents, "cartao_online", until));
  } else if (ev.kind === "vencido") {
    // O cartão recusou: guarda o link da fatura para a barbearia reenviar.
    await db.update(subscriptions).set({ payUrl: ev.invoiceUrl ?? sub.payUrl }).where(eq(subscriptions.id, sub.id));
    if (!existing) await db.insert(charges).values({ id: uuid(), shopId, clientId: sub.clientId, subscriptionId: sub.id, amountCents: ev.valueCents, description: "Cartão recusado",
      status: "pendente", dueAt: new Date(`${ev.dueDate}T12:00:00-03:00`).toISOString(), provider: "asaas", providerId: ev.paymentId, payUrl: ev.invoiceUrl, createdAt: nowIso });
  } else if (existing && (ev.kind === "estornado" || ev.kind === "removido")) {
    await db.update(charges).set({ status: "cancelado" }).where(eq(charges.id, existing.id));
  }
  return Response.json({ ok: true });
}
