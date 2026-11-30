// Acesso ao banco (D1) para o painel e o CRM. Toda função recebe o shopId
// e filtra por ele: uma barbearia nunca enxerga dados de outra.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { getDb } from "../../db";
import {
  appointments, barbershops, campaigns, clients, crmMessages, crmRules, crmSettings, members, plans, professionals, services, subscriptions,
} from "../../db/schema";
import { subStatus, type Viewer } from "./access";
import { buildDemo } from "./demo";
import {
  DEFAULT_TEMPLATES, planAutomations, planCampaign, planRules, returnInfo,
  type Appointment, type AppointmentStatus, type PlannedMessage, type Rule, type Segment, type Settings, type Shop,
} from "./engine";

type Db = ReturnType<typeof getDb>;

export const uuid = () => crypto.randomUUID();

export async function getShopForUser(db: Db, userId: string) {
  const [shop] = await db.select().from(barbershops).where(eq(barbershops.ownerUserId, userId)).limit(1);
  return shop ?? null;
}

/**
 * Descobre a barbearia e a área de quem entrou: dono (criou a barbearia),
 * recepção (convidada por e-mail), barbeiro (e-mail no cadastro da equipe)
 * ou cliente (e-mail no cadastro do cliente).
 */
export async function resolveAccess(db: Db, userId: string, email: string | null): Promise<{ shop: Shop; viewer: Viewer } | null> {
  const own = await getShopForUser(db, userId);
  if (own) return { shop: own, viewer: { role: "dono" } };
  const mail = email?.trim().toLowerCase();
  if (!mail) return null;
  const byShop = async (shopId: string) => (await db.select().from(barbershops).where(eq(barbershops.id, shopId)).limit(1))[0];
  const [member] = await db.select().from(members).where(eq(members.email, mail)).limit(1);
  if (member) return { shop: await byShop(member.shopId), viewer: { role: "recepcao" } };
  const [pro] = await db.select().from(professionals).where(and(eq(professionals.email, mail), isNull(professionals.removedAt))).limit(1);
  if (pro) return { shop: await byShop(pro.shopId), viewer: { role: "barbeiro", professionalId: pro.id } };
  const [client] = await db.select().from(clients).where(eq(clients.email, mail)).limit(1);
  if (client) return { shop: await byShop(client.shopId), viewer: { role: "cliente", clientId: client.id } };
  return null;
}

export async function createShop(db: Db, userId: string, name: string) {
  const id = uuid();
  await db.batch([
    db.insert(barbershops).values({ id, ownerUserId: userId, name, createdAt: new Date().toISOString() }).onConflictDoNothing(),
    db.insert(crmSettings).values({
      shopId: id,
      reminderTemplate: DEFAULT_TEMPLATES.reminder,
      returnTemplate: DEFAULT_TEMPLATES.return,
      birthdayTemplate: DEFAULT_TEMPLATES.birthday,
    }).onConflictDoNothing(),
  ]);
  return getShopForUser(db, userId);
}

export async function getSettings(db: Db, shopId: string): Promise<Settings> {
  const [row] = await db.select().from(crmSettings).where(eq(crmSettings.shopId, shopId)).limit(1);
  const { shopId: _ignored, ...settings } = row;
  return settings;
}

/** Agendamentos com nome do serviço e do profissional, no formato do motor. */
async function loadAppointments(db: Db, shopId: string) {
  const rows = await db
    .select({
      id: appointments.id, clientId: appointments.clientId, startsAt: appointments.startsAt, status: appointments.status,
      serviceId: appointments.serviceId, professionalId: appointments.professionalId,
      serviceName: services.name, durationMin: services.durationMin, suggestedCents: services.priceCents,
      chargedCents: appointments.priceCents, professionalName: professionals.name,
      paymentMethod: appointments.paymentMethod, subscriptionId: appointments.subscriptionId, referencePhoto: appointments.referencePhoto,
    })
    .from(appointments)
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(professionals, eq(professionals.id, appointments.professionalId))
    .where(eq(appointments.shopId, shopId))
    .orderBy(appointments.startsAt);
  // Vale o valor que quem atendeu definiu; sem ele, o preço sugerido do serviço.
  return rows.map(({ suggestedCents, chargedCents, ...r }) => ({
    ...r, status: r.status as AppointmentStatus, priceCents: chargedCents ?? suggestedCents, priceSet: chargedCents !== null,
  }));
}

async function sentKeys(db: Db, shopId: string) {
  const rows = await db.select({ key: crmMessages.dedupeKey }).from(crmMessages).where(eq(crmMessages.shopId, shopId));
  return new Set(rows.map((r) => r.key));
}

/**
 * Grava as mensagens planejadas. No modo simulado, gravar = "enviar".
 * O índice único (shop_id, dedupe_key) descarta repetições mesmo com
 * execuções simultâneas. Quando houver um provedor real, o envio entra aqui.
 */
async function deliver(db: Db, shopId: string, planned: PlannedMessage[], now: Date) {
  if (!planned.length) return 0;
  const sentAt = now.toISOString();
  const inserts = planned.map((m) => db.insert(crmMessages).values({
    id: uuid(), shopId, clientId: m.clientId, kind: m.kind, dedupeKey: m.dedupeKey,
    appointmentId: m.appointmentId ?? null, campaignId: m.campaignId ?? null, ruleId: m.ruleId ?? null,
    body: m.body, channel: "simulado", status: "enviada", sentAt,
  }).onConflictDoNothing().returning({ id: crmMessages.id }));
  const results = await db.batch(inserts as [typeof inserts[number], ...typeof inserts]);
  return results.reduce((total, rows) => total + rows.length, 0);
}

async function engineInput(db: Db, shop: Shop, now: Date) {
  const [clientRows, appts, keys] = await Promise.all([
    db.select().from(clients).where(eq(clients.shopId, shop.id)),
    loadAppointments(db, shop.id),
    sentKeys(db, shop.id),
  ]);
  return { shop, clients: clientRows, appointments: appts as Appointment[], sentKeys: keys, now };
}

/** Roda as automações de uma barbearia. Seguro para chamar a qualquer momento e quantas vezes for preciso. */
export async function runAutomations(db: Db, shop: Shop, now = new Date()) {
  const [settings, input, rules, subs] = await Promise.all([getSettings(db, shop.id), engineInput(db, shop, now), loadRules(db, shop.id), loadSubscriptions(db, shop.id)]);
  const planned = [
    ...planAutomations({ ...input, settings }),
    ...planRules({ ...input, rules, subscriptions: subs.map((x) => ({ ...x, status: subStatus(x, now.getTime()) })) }),
  ];
  return deliver(db, shop.id, planned, now);
}

async function loadRules(db: Db, shopId: string): Promise<Rule[]> {
  const rows = await db.select().from(crmRules).where(eq(crmRules.shopId, shopId)).orderBy(crmRules.createdAt);
  return rows.map((r) => ({ ...r, trigger: r.trigger as Rule["trigger"] }));
}

async function loadPlans(db: Db, shopId: string) {
  const rows = await db.select().from(plans).where(eq(plans.shopId, shopId)).orderBy(plans.priceCents);
  return rows.map((p) => ({ ...p, serviceIds: JSON.parse(p.serviceIds) as string[] }));
}

async function loadSubscriptions(db: Db, shopId: string) {
  const rows = await db.select({ sub: subscriptions, planName: plans.name }).from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId)).where(eq(subscriptions.shopId, shopId));
  return rows.map((r) => ({ ...r.sub, planName: r.planName }));
}

export async function runAllShops(db: Db, now = new Date()) {
  const shops = await db.select().from(barbershops);
  let sent = 0;
  for (const shop of shops) sent += await runAutomations(db, shop, now);
  return { shops: shops.length, sent };
}

export async function sendCampaign(db: Db, shop: Shop, data: { name: string; message: string; segment: Segment }, now = new Date()) {
  const id = uuid();
  await db.insert(campaigns).values({ id, shopId: shop.id, ...data, createdAt: now.toISOString() });
  const subs = await loadSubscriptions(db, shop.id);
  const subscriberIds = new Set(subs.filter((x) => subStatus(x, now.getTime()) !== "cancelado").map((x) => x.clientId));
  const planned = planCampaign({ id, message: data.message, segment: data.segment }, { ...(await engineInput(db, shop, now)), subscriberIds });
  const sent = await deliver(db, shop.id, planned, now);
  await db.update(campaigns).set({ sentAt: now.toISOString(), recipients: sent })
    .where(and(eq(campaigns.id, id), eq(campaigns.shopId, shop.id)));
  return sent;
}

/** Verifica se o profissional já está ocupado no período. */
export async function hasConflict(db: Db, shopId: string, professionalId: string, startsAt: Date, durationMin: number, ignoreId?: string) {
  const appts = await loadAppointments(db, shopId);
  const start = startsAt.getTime();
  const end = start + durationMin * 60_000;
  return appts.some((a) => {
    if (a.id === ignoreId || a.professionalId !== professionalId) return false;
    if (a.status !== "agendado" && a.status !== "confirmado") return false;
    const s = Date.parse(a.startsAt);
    return start < s + a.durationMin * 60_000 && s < end;
  });
}

/** Resposta (simulada) do cliente a uma mensagem. */
export async function applyReply(db: Db, shopId: string, messageId: string, reply: "confirmar" | "cancelar" | "parar", now = new Date()) {
  const [message] = await db.select().from(crmMessages)
    .where(and(eq(crmMessages.id, messageId), eq(crmMessages.shopId, shopId))).limit(1);
  if (!message) return false;
  await db.update(crmMessages).set({ reply, repliedAt: now.toISOString() }).where(eq(crmMessages.id, message.id));
  if (reply === "parar") {
    await db.update(clients).set({ optedOutAt: now.toISOString() })
      .where(and(eq(clients.id, message.clientId), eq(clients.shopId, shopId)));
  } else if (message.appointmentId) {
    await db.update(appointments).set({ status: reply === "confirmar" ? "confirmado" : "cancelado" })
      .where(and(eq(appointments.id, message.appointmentId), eq(appointments.shopId, shopId), inArray(appointments.status, ["agendado", "confirmado"])));
  }
  return true;
}

/** Tudo o que o painel mostra. */
export async function loadDashboard(db: Db, shop: Shop, now = new Date()) {
  const [settings, clientRows, serviceRows, professionalRows, appts, messages, campaignRows, planRows, subRows, ruleRows, memberRows] = await Promise.all([
    getSettings(db, shop.id),
    db.select().from(clients).where(eq(clients.shopId, shop.id)).orderBy(clients.name),
    db.select().from(services).where(eq(services.shopId, shop.id)).orderBy(services.name),
    db.select().from(professionals).where(eq(professionals.shopId, shop.id)).orderBy(professionals.name),
    loadAppointments(db, shop.id),
    db.select().from(crmMessages).where(eq(crmMessages.shopId, shop.id)).orderBy(desc(crmMessages.sentAt)).limit(200),
    db.select().from(campaigns).where(eq(campaigns.shopId, shop.id)).orderBy(desc(campaigns.createdAt)).limit(50),
    loadPlans(db, shop.id),
    loadSubscriptions(db, shop.id),
    loadRules(db, shop.id),
    db.select().from(members).where(eq(members.shopId, shop.id)),
  ]);
  const clientsView = clientRows.map((c) => {
    const visits = appts.filter((a) => a.clientId === c.id && a.status === "concluido");
    const info = returnInfo(c, appts as Appointment[], settings, now);
    return {
      ...c,
      visits: visits.length,
      lastVisit: visits[visits.length - 1]?.startsAt ?? null,
      intervalDays: info?.intervalDays ?? null,
      returnDueAt: info?.dueAt.toISOString() ?? null,
    };
  });
  return {
    shop, settings, clients: clientsView, services: serviceRows, professionals: professionalRows, appointments: appts, messages, campaigns: campaignRows,
    plans: planRows, subscriptions: subRows, rules: ruleRows, members: memberRows,
  };
}

/** Dados de exemplo para conhecer o painel. Só cria se a barbearia ainda não tem clientes. */
export async function seedDemo(db: Db, shop: Shop, now = new Date()) {
  const existing = await db.select({ id: clients.id }).from(clients).where(eq(clients.shopId, shop.id)).limit(1);
  if (existing.length) return false;
  const d = buildDemo(now, uuid, shop.name);
  const created = now.toISOString();
  const shopId = shop.id;
  // O D1 aceita até 100 valores por comando: grava em lotes que respeitam esse limite.
  const insertMany = async <T extends Record<string, unknown>>(table: Parameters<typeof db.insert>[0], rows: T[]) => {
    if (!rows.length) return;
    const size = Math.max(1, Math.floor(99 / Object.keys(rows[0]).length));
    for (let i = 0; i < rows.length; i += size) await db.insert(table).values(rows.slice(i, i + size) as never);
  };
  await insertMany(services, d.services.map((r) => ({ ...r, shopId })));
  await insertMany(professionals, d.professionals.map((r) => ({ ...r, shopId })));
  await insertMany(clients, d.clients.map((r) => ({ ...r, shopId, createdAt: created })));
  await insertMany(appointments, d.appointments.map((r) => ({
    ...r, paymentMethod: r.paymentMethod ?? null, subscriptionId: r.subscriptionId ?? null, priceCents: r.priceCents ?? null, shopId, createdAt: created,
  })));
  await insertMany(campaigns, d.campaigns.map((r) => ({ ...r, shopId })));
  await insertMany(crmMessages, d.messages.map((r) => ({ ...r, id: uuid(), shopId, channel: "simulado", status: "enviada" })));
  await insertMany(plans, d.plans.map((r) => ({ ...r, shopId })));
  await insertMany(subscriptions, d.subscriptions.map((r) => ({ ...r, shopId })));
  await insertMany(crmRules, d.rules.map((r) => ({ ...r, shopId })));
  return true;
}

/** Apaga os dados da barbearia (menos o nome e as automações) e carrega o exemplo completo. */
export async function resetWithDemo(db: Db, shop: Shop, now = new Date()) {
  await db.batch([
    db.delete(crmMessages).where(eq(crmMessages.shopId, shop.id)),
    db.delete(subscriptions).where(eq(subscriptions.shopId, shop.id)),
    db.delete(plans).where(eq(plans.shopId, shop.id)),
    db.delete(crmRules).where(eq(crmRules.shopId, shop.id)),
    db.delete(appointments).where(eq(appointments.shopId, shop.id)),
    db.delete(campaigns).where(eq(campaigns.shopId, shop.id)),
    db.delete(clients).where(eq(clients.shopId, shop.id)),
    db.delete(services).where(eq(services.shopId, shop.id)),
    db.delete(professionals).where(eq(professionals.shopId, shop.id)),
  ]);
  return seedDemo(db, shop, now);
}

/** Mensagem escrita pela barbearia (manual) ou pelo cliente (cliente) numa conversa. */
export async function sendManual(db: Db, shopId: string, clientId: string, body: string, now = new Date(), attachment: string | null = null, kind: "manual" | "cliente" = "manual") {
  const [client] = await db.select().from(clients).where(and(eq(clients.id, clientId), eq(clients.shopId, shopId))).limit(1);
  if (!client) return false;
  const id = uuid();
  await db.insert(crmMessages).values({
    id, shopId, clientId, kind, dedupeKey: `${kind}:${id}`, body, attachment, channel: "simulado", status: "enviada", sentAt: now.toISOString(),
  });
  return true;
}
