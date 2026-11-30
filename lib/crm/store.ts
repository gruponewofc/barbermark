// Acesso ao banco (D1) para o painel e o CRM. Toda função recebe o shopId
// e filtra por ele: uma barbearia nunca enxerga dados de outra.
import { and, desc, eq, inArray } from "drizzle-orm";
import type { getDb } from "../../db";
import {
  appointments, barbershops, campaigns, clients, crmMessages, crmSettings, professionals, services,
} from "../../db/schema";
import {
  DEFAULT_TEMPLATES, planAutomations, planCampaign, returnInfo,
  type Appointment, type AppointmentStatus, type PlannedMessage, type Segment, type Settings, type Shop,
} from "./engine";

type Db = ReturnType<typeof getDb>;

export const uuid = () => crypto.randomUUID();

export async function getShopForUser(db: Db, userId: string) {
  const [shop] = await db.select().from(barbershops).where(eq(barbershops.ownerUserId, userId)).limit(1);
  return shop ?? null;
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
      serviceName: services.name, durationMin: services.durationMin, priceCents: services.priceCents,
      professionalName: professionals.name,
    })
    .from(appointments)
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(professionals, eq(professionals.id, appointments.professionalId))
    .where(eq(appointments.shopId, shopId))
    .orderBy(appointments.startsAt);
  return rows.map((r) => ({ ...r, status: r.status as AppointmentStatus }));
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
    appointmentId: m.appointmentId ?? null, campaignId: m.campaignId ?? null,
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
  const [settings, input] = await Promise.all([getSettings(db, shop.id), engineInput(db, shop, now)]);
  return deliver(db, shop.id, planAutomations({ ...input, settings }), now);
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
  const planned = planCampaign({ id, message: data.message, segment: data.segment }, await engineInput(db, shop, now));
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
  const [settings, clientRows, serviceRows, professionalRows, appts, messages, campaignRows] = await Promise.all([
    getSettings(db, shop.id),
    db.select().from(clients).where(eq(clients.shopId, shop.id)).orderBy(clients.name),
    db.select().from(services).where(eq(services.shopId, shop.id)).orderBy(services.name),
    db.select().from(professionals).where(eq(professionals.shopId, shop.id)).orderBy(professionals.name),
    loadAppointments(db, shop.id),
    db.select().from(crmMessages).where(eq(crmMessages.shopId, shop.id)).orderBy(desc(crmMessages.sentAt)).limit(200),
    db.select().from(campaigns).where(eq(campaigns.shopId, shop.id)).orderBy(desc(campaigns.createdAt)).limit(50),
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
  return { shop, settings, clients: clientsView, services: serviceRows, professionals: professionalRows, appointments: appts, messages, campaigns: campaignRows };
}

/** Dados de exemplo para ver o CRM funcionando. Só cria se a barbearia ainda não tem clientes. */
export async function seedDemo(db: Db, shop: Shop, now = new Date()) {
  const existing = await db.select({ id: clients.id }).from(clients).where(eq(clients.shopId, shop.id)).limit(1);
  if (existing.length) return false;
  const day = 86_400_000;
  const at = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();
  const s = { corte: uuid(), barba: uuid(), combo: uuid() };
  const p = { caio: uuid(), lucas: uuid() };
  const c = { joao: uuid(), pedro: uuid(), marcos: uuid(), rafael: uuid(), bruno: uuid() };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: shop.timezone, month: "2-digit", day: "2-digit" }).format(now);
  const created = now.toISOString();
  const appt = (clientId: string, serviceId: string, professionalId: string, startsAt: string, status: AppointmentStatus) =>
    db.insert(appointments).values({ id: uuid(), shopId: shop.id, clientId, serviceId, professionalId, startsAt, status, createdAt: created });

  await db.batch([
    db.insert(services).values([
      { id: s.corte, shopId: shop.id, name: "Corte", durationMin: 30, priceCents: 5000 },
      { id: s.barba, shopId: shop.id, name: "Barba", durationMin: 30, priceCents: 4000 },
      { id: s.combo, shopId: shop.id, name: "Corte + barba", durationMin: 45, priceCents: 9000 },
    ]),
    db.insert(professionals).values([
      { id: p.caio, shopId: shop.id, name: "Caio" },
      { id: p.lucas, shopId: shop.id, name: "Lucas" },
    ]),
    db.insert(clients).values([
      // Horário daqui a 20 minutos → recebe o lembrete.
      { id: c.joao, shopId: shop.id, name: "João Pereira", phone: "11988887777", birthday: "1992-07-10", consent: true, createdAt: created },
      // Volta a cada 14 dias e está no 16º dia sem reserva → recebe convite de retorno.
      { id: c.pedro, shopId: shop.id, name: "Pedro Almeida", phone: "11977776666", birthday: "1988-01-22", consent: true, createdAt: created },
      // Aniversário hoje → recebe parabéns (a partir das 9h).
      { id: c.marcos, shopId: shop.id, name: "Marcos Souza", phone: "11966665555", birthday: `1995-${today}`, consent: true, createdAt: created },
      // Sumido há 2 meses → entra no segmento "inativos" das campanhas.
      { id: c.rafael, shopId: shop.id, name: "Rafael Costa", phone: "11955554444", birthday: null, consent: true, createdAt: created },
      // Não autorizou mensagens → o CRM nunca envia nada para ele.
      { id: c.bruno, shopId: shop.id, name: "Bruno Lima", phone: "11944443333", birthday: `1990-${today}`, consent: false, createdAt: created },
    ]),
  ]);
  await db.batch([
    appt(c.joao, s.corte, p.caio, at(-40 * day), "concluido"),
    appt(c.joao, s.corte, p.caio, at(20 * 60_000), "agendado"),
    appt(c.pedro, s.combo, p.lucas, at(-44 * day), "concluido"),
    appt(c.pedro, s.combo, p.lucas, at(-30 * day), "concluido"),
    appt(c.pedro, s.combo, p.lucas, at(-16 * day), "concluido"),
    appt(c.marcos, s.barba, p.lucas, at(-10 * day), "concluido"),
    appt(c.rafael, s.corte, p.caio, at(-60 * day), "concluido"),
    appt(c.bruno, s.corte, p.caio, at(-5 * day), "concluido"),
    appt(c.bruno, s.barba, p.lucas, at(2 * day), "agendado"),
  ]);
  return true;
}
