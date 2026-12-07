// Painel do CRM Barbermark em versão de teste, publicado como página do Claude.
// É o mesmo painel (app/painel/page.tsx), o mesmo motor de regras
// (lib/crm/engine.ts) e as mesmas permissões (lib/crm/access.ts) do sistema.
// A diferença: em vez do servidor (/api/painel), as ações rodam aqui no
// navegador e os dados ficam no banco desta página. O dono do link usa
// "Ver como" para testar as áreas da recepção, do barbeiro e do cliente.
import { Fragment, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Painel from "/home/user/barbermark/app/painel/page";
import Entrar from "/home/user/barbermark/app/entrar/page";
import CriarConta from "/home/user/barbermark/app/criar-conta/page";
import Convite from "/home/user/barbermark/app/convite/[token]/page";
import AppCliente from "/home/user/barbermark/app/b/[slug]/page";
import Admin from "/home/user/barbermark/app/admin/page";
import { Icon } from "/home/user/barbermark/app/effects";
import { hashPassword, passwordProblem, sixDigits, slugify, verifyPassword } from "/home/user/barbermark/lib/auth/crypto";
import { samePhone } from "/home/user/barbermark/lib/whatsapp/inbound";
import { DEFAULT_COLOR, normalizeHex } from "/home/user/barbermark/lib/theme";
import { addMonth, can, coverage, parsePlanRow, scope, subStatus, type Role, type Viewer } from "/home/user/barbermark/lib/crm/access";
import { buildDemo } from "/home/user/barbermark/lib/crm/demo";
import { cardLinkMessage, counterReminder, planCharges, receiptMessage, renewAfterPayment, type PayMethod } from "/home/user/barbermark/lib/crm/billing";
import { validCpf } from "/home/user/barbermark/lib/payments/asaas";
import { longDayLabel, parseHours, slotProblem, waitlistMatches, waitlistMessage, type Block } from "/home/user/barbermark/lib/crm/schedule";
import {
  DEFAULT_TEMPLATES, planAutomations, planCampaign, planRules, returnInfo, TRIGGERS,
  type Appointment, type Client, type PlannedMessage, type Rule, type Segment, type Settings, type Shop,
} from "/home/user/barbermark/lib/crm/engine";

type Snap = { id: string; exists: boolean; data(): Record<string, unknown> | undefined };
type DocRef = { get(): Promise<Snap>; set(d: Record<string, unknown>): Promise<void>; update(d: Record<string, unknown>): Promise<void>; delete(): Promise<void> };
type Db = { doc(p: string): DocRef; collection(p: string): { doc(id?: string): DocRef; get(): Promise<{ docs: Snap[] }> } };
type ClaudeRuntime = { use(name: string): Promise<unknown> };
const runtime = (window as unknown as { claude?: ClaudeRuntime }).claude;
const dbPromise = (runtime?.use("db") ?? Promise.resolve(null)) as Promise<Db | null>;
const userPromise = (runtime?.use("user") ?? Promise.resolve(null)) as Promise<{ isOwner(): Promise<boolean> } | null>;
type Assets = { upload(b: Blob): Promise<{ id: string; url: string; sizeBytes: number; contentType: string }> };
const assetsPromise = (runtime?.use("assets") ?? Promise.resolve(null)) as Promise<Assets | null>;

class UserError extends Error {}
const uuid = () => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const COLLECTIONS = ["clients", "services", "professionals", "appointments", "messages", "campaigns", "plans", "subscriptions", "rules", "members", "blocks", "waitlist", "products", "stockMoves", "charges"] as const;

type Row = Record<string, unknown> & { id: string };
async function all(db: Db, name: string): Promise<Row[]> {
  const snap = await db.collection(name).get();
  return snap.docs.filter((d) => d.exists).map((d) => ({ ...(d.data() ?? {}), id: d.id }));
}

type Data = {
  shop: Shop; settings: Settings; clients: (Client & { createdAt: string; email?: string | null })[];
  services: { id: string; name: string; durationMin: number; priceCents: number; removedAt?: string | null }[];
  professionals: { id: string; name: string; removedAt?: string | null; commissionPct?: number; email?: string | null }[];
  rawAppointments: Row[]; messages: Row[]; campaigns: Row[];
  plans: { id: string; name: string; priceCents: number; serviceIds: string[]; quantity: number | null; discountPct: number; removedAt?: string | null; description?: string }[];
  subscriptions: { id: string; clientId: string; planId: string; startedAt: string; renewsAt: string; lastPaidAt: string | null; status: string }[];
  rules: Rule[]; members: Row[];
  blocks: Block[]; waitlist: Row[]; products: Row[]; stockMoves: Row[]; charges: Row[];
};

async function loadAll(db: Db): Promise<Data | null> {
  const [shopSnap, settingsSnap] = await Promise.all([db.doc("crm/shop").get(), db.doc("crm/settings").get()]);
  if (!shopSnap.exists) return null;
  const rows = await Promise.all(COLLECTIONS.map((n) => all(db, n)));
  const by = Object.fromEntries(COLLECTIONS.map((n, i) => [n, rows[i]])) as Record<typeof COLLECTIONS[number], Row[]>;
  return {
    shop: shopSnap.data() as Shop, settings: { billingEnabled: true, billingDaysBefore: 3, billingProvider: "simulado", ...(settingsSnap.data() as Settings) },
    clients: by.clients as unknown as Data["clients"], services: by.services as unknown as Data["services"],
    professionals: (by.professionals as unknown as Data["professionals"]).map((p) => ({ commissionPct: 40, ...p })),
    rawAppointments: by.appointments, messages: by.messages, campaigns: by.campaigns,
    plans: by.plans.map((p) => parsePlanRow({ ...p, serviceIds: typeof p.serviceIds === "string" ? p.serviceIds : JSON.stringify(p.serviceIds ?? []), limits: (p.limits as string) ?? null, perks: (p.perks as string) ?? null })) as unknown as Data["plans"],
    subscriptions: by.subscriptions as unknown as Data["subscriptions"],
    rules: by.rules as unknown as Rule[], members: by.members,
    blocks: by.blocks as unknown as Block[], waitlist: by.waitlist, products: by.products,
    stockMoves: [...by.stockMoves].sort((a, b) => String(b.at).localeCompare(String(a.at))),
    charges: [...by.charges].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
  };
}

/** Agendamentos com nome do serviço e do profissional, no formato do motor. */
function joined(d: Data) {
  const svc = new Map(d.services.map((s) => [s.id, s]));
  const pro = new Map(d.professionals.map((p) => [p.id, p]));
  return d.rawAppointments.flatMap((a) => {
    const s = svc.get(String(a.serviceId)); const p = pro.get(String(a.professionalId));
    if (!s || !p) return [];
    const charged = typeof a.priceCents === "number" ? a.priceCents : null;
    return [{ id: a.id, clientId: String(a.clientId), startsAt: String(a.startsAt), status: a.status as Appointment["status"],
      serviceId: s.id, professionalId: p.id, serviceName: s.name, durationMin: s.durationMin, priceCents: charged ?? s.priceCents, priceSet: charged !== null,
      professionalName: p.name, paymentMethod: (a.paymentMethod as string) ?? null, subscriptionId: (a.subscriptionId as string) ?? null, referencePhoto: (a.referencePhoto as string) ?? null }];
  }).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

const subsWithPlan = (d: Data) => d.subscriptions.map((x) => ({ ...x, planName: d.plans.find((p) => p.id === x.planId)?.name ?? "Plano" }));

/** Grava mensagens planejadas. O id do documento é a chave anti-repetição: a mesma mensagem nunca sai duas vezes. */
async function deliver(db: Db, d: Data, planned: PlannedMessage[], now: Date) {
  const have = new Set(d.messages.map((m) => m.id));
  let sent = 0;
  for (const m of planned) {
    const id = m.dedupeKey;
    if (have.has(id)) continue;
    await db.collection("messages").doc(id).set({
      clientId: m.clientId, kind: m.kind, dedupeKey: m.dedupeKey, appointmentId: m.appointmentId ?? null,
      campaignId: m.campaignId ?? null, ruleId: m.ruleId ?? null, body: m.body, channel: "simulado", status: "enviada",
      sentAt: now.toISOString(), reply: null, replyText: null, repliedAt: null,
    });
    have.add(id); sent++;
  }
  return sent;
}

async function runAutomations(db: Db, d: Data, now = new Date()) {
  const input = { shop: d.shop, clients: d.clients, appointments: joined(d), sentKeys: new Set(d.messages.map((m) => m.id)), now };
  const planned = [
    ...planAutomations({ ...input, settings: d.settings }),
    ...planRules({ ...input, rules: d.rules, subscriptions: subsWithPlan(d).map((x) => ({ ...x, status: subStatus(x, now.getTime()) })) }),
  ];
  // Lista de espera: avisa quando abre vaga (uma vez por vaga).
  const active = d.waitlist.filter((w) => w.status === "ativo").map((w) => ({ ...(w as unknown as { id: string; clientId: string; serviceId: string; professionalId: string | null; day: string; status: string }), from: String(w.fromTime), to: String(w.toTime) }));
  for (const m of waitlistMatches(active, d.services, d.professionals, d.blocks, input.appointments, now.getTime())) {
    const client = d.clients.find((c) => c.id === m.entry.clientId);
    if (!client || !client.consent || client.optedOutAt) continue;
    planned.push({ kind: "espera", clientId: client.id, dedupeKey: `espera:${m.entry.id}:${m.startsAt}`, body: waitlistMessage({
      nome: client.name.split(" ")[0], barbearia: d.shop.name, dia: longDayLabel(m.entry.day), hora: m.time,
      profissional: d.professionals.find((p) => p.id === m.professionalId)?.name ?? "barbeiro", servico: d.services.find((x) => x.id === m.entry.serviceId)?.name ?? "o serviço" }) });
  }
  // Cobrança automática dos planos (gateway simulado no link de teste).
  const settings = d.settings as Settings & { billingEnabled?: boolean; billingDaysBefore?: number };
  if (settings.billingEnabled !== false) {
    // No cartão a cobrança é automática; aqui só quem paga no balcão.
    const counterSubs = d.subscriptions.filter((x) => (x as { payMode?: string }).payMode !== "cartao");
    for (const c of planCharges(counterSubs, d.plans, d.charges as never, now.getTime(), settings.billingDaysBefore ?? 3)) {
      const client = d.clients.find((x) => x.id === c.clientId);
      if (!client) continue;
      const id = uuid();
      const row = { clientId: client.id, subscriptionId: c.subscriptionId, amountCents: c.amountCents, description: c.description, status: "pendente", dueAt: c.dueAt, paidAt: null,
        provider: "balcao", providerId: null, pixCode: null, payUrl: null, method: null, createdAt: now.toISOString() };
      await db.collection("charges").doc(id).set(row);
      d.charges.push({ id, ...row });
      if (client.consent && !client.optedOutAt) planned.push({ kind: "cobranca", clientId: client.id, dedupeKey: `cobranca:${id}`,
        body: counterReminder(client.name.split(" ")[0], c.description.split(" · ")[0], c.amountCents, c.dueAt, d.shop.name) });
    }
  }
  return deliver(db, d, planned, now);
}

function dashboard(d: Data, now = new Date()) {
  const appts = joined(d);
  const clients = d.clients.map((c) => {
    const visits = appts.filter((a) => a.clientId === c.id && a.status === "concluido");
    const info = returnInfo(c, appts, d.settings, now);
    return { ...c, visits: visits.length, lastVisit: visits[visits.length - 1]?.startsAt ?? null, intervalDays: info?.intervalDays ?? null, returnDueAt: info?.dueAt.toISOString() ?? null };
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const byDesc = (k: string) => (a: Row, b: Row) => String(b[k] ?? "").localeCompare(String(a[k] ?? ""));
  return {
    shop: d.shop, settings: d.settings, clients,
    services: [...d.services].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    professionals: [...d.professionals].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    appointments: appts,
    messages: [...d.messages].sort(byDesc("sentAt")).slice(0, 300),
    campaigns: [...d.campaigns].sort(byDesc("createdAt")).slice(0, 50),
    plans: [...d.plans].sort((a, b) => a.priceCents - b.priceCents),
    subscriptions: subsWithPlan(d), rules: d.rules, members: d.members,
    blocks: d.blocks, waitlist: d.waitlist, products: [...d.products].sort((a, b) => String(a.name).localeCompare(String(b.name), "pt-BR")),
    stockMoves: d.stockMoves.slice(0, 300), charges: d.charges.slice(0, 200),
  };
}

const ROLES: Role[] = ["dono", "recepcao", "barbeiro", "cliente"];
/** No link de teste, quem abre é o dono; "Ver como" troca a área para conferir. */
function viewerFrom(como: unknown, comoId: unknown): Viewer {
  if (typeof como !== "string" || !ROLES.includes(como as Role) || como === "dono") return { role: "dono" };
  const id = typeof comoId === "string" && comoId ? comoId : null;
  return { role: como as Role, professionalId: como === "barbeiro" ? id : null, clientId: como === "cliente" ? id : null };
}

async function state(db: Db, viewer: Viewer, realRole: Role = "dono", me: { name: string; email: string } | null = null) {
  let d = await loadAll(db);
  if (!d) return { shop: null };
  if (await runAutomations(db, d)) d = (await loadAll(db))!;
  const wa = (await db.doc("crm/whatsapp").get()).data() ?? null;
  const whatsapp = wa && (viewer.role === "dono" || viewer.role === "recepcao") ? { provider: "simulado", instanceId: "teste…", status: String(wa.status), phone: (wa.phone as string) ?? null, lastError: null, connectedAt: (wa.connectedAt as string) ?? null } : null;
  const gw = (await db.doc("crm/gateway").get()).data() ?? null;
  const gateway = gw && viewer.role === "dono" ? { provider: "simulado", env: String(gw.env), webhookOk: true, lastError: null, keyEnd: String(gw.keyEnd) } : null;
  return { ...scope(dashboard(d) as unknown as Parameters<typeof scope>[0], viewer), realRole, whatsapp, waServer: viewer.role === "dono", gateway, cardEnabled: !!gw,
    slug: slugify(d.shop.name), me };
}

async function seedDemo(db: Db, d: Data, now = new Date()) {
  if (d.clients.length) throw new UserError("Os dados de exemplo só podem ser criados numa barbearia sem clientes.");
  const demo = buildDemo(now, uuid, d.shop.name);
  const created = now.toISOString();
  type W = [string, string, Record<string, unknown>];
  const writes: W[] = [
    ...demo.services.map(({ id, ...r }) => ["services", id, r] as W),
    ...demo.professionals.map(({ id, ...r }) => ["professionals", id, r] as W),
    ...demo.clients.map(({ id, ...r }) => ["clients", id, { ...r, optedOutAt: null, createdAt: created }] as W),
    ...demo.appointments.map(({ id, ...r }) => ["appointments", id, { ...r, createdAt: created }] as W),
    ...demo.campaigns.map(({ id, ...r }) => ["campaigns", id, r] as W),
    ...demo.messages.map(({ id: _id, ...r }) => ["messages", r.dedupeKey, { ...r, channel: "simulado", status: "enviada" }] as W),
    ...demo.plans.map(({ id, ...r }) => ["plans", id, r] as W),
    ...demo.subscriptions.map(({ id, ...r }) => ["subscriptions", id, r] as W),
    ...demo.rules.map(({ id, ...r }) => ["rules", id, r] as W),
    ...demo.products.map(({ id, ...r }) => ["products", id, r] as W),
    ...demo.stockMoves.map(({ id, ...r }) => ["stockMoves", id, r] as W),
    ...demo.blocks.map(({ id, ...r }) => ["blocks", id, r] as W),
    ...demo.waitlist.map(({ id, ...r }) => ["waitlist", id, r] as W),
  ];
  // Grava em lotes para não sobrecarregar o banco da página.
  for (let i = 0; i < writes.length; i += 12) {
    await Promise.all(writes.slice(i, i + 12).map(([col, id, data]) => db.collection(col).doc(id).set(data)));
  }
}

const text = (v: unknown, max: number, label: string) => {
  const s = String(v ?? "").trim();
  if (!s || s.length > max) throw new UserError(`Confira o campo ${label}.`);
  return s;
};
const emailOrNull = (v: unknown) => { const s = String(v ?? "").trim().toLowerCase(); if (!s) return null; if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new UserError("Confira o e-mail."); return s; };

async function handle(db: Db, body: Record<string, unknown>, viewer: Viewer) {
  const now = new Date();
  const action = String(body.action);
  if (action === "criar_barbearia") {
    await db.doc("crm/shop").set({ id: "main", name: text(body.name, 80, "nome"), timezone: "America/Sao_Paulo", createdAt: now.toISOString() });
    await db.doc("crm/settings").set({
      reminderEnabled: true, reminderMinutes: 30, reminderTemplate: DEFAULT_TEMPLATES.reminder,
      returnEnabled: true, returnGraceDays: 2, returnMinVisits: 2, returnTemplate: DEFAULT_TEMPLATES.return,
      birthdayEnabled: true, birthdayDiscount: "10%", birthdayTemplate: DEFAULT_TEMPLATES.birthday,
    });
    return;
  }
  const d = await loadAll(db);
  if (!d) throw new UserError("Cadastre sua barbearia primeiro.");
  if (!can(viewer.role, action)) throw new UserError("Sua área não tem permissão para isso.");
  const appts = joined(d);
  const myAppt = (apptId: unknown) => {
    const a = d.rawAppointments.find((x) => x.id === apptId);
    if (!a) throw new UserError("Atendimento não encontrado.");
    if (viewer.role === "barbeiro" && a.professionalId !== viewer.professionalId) throw new UserError("Esse atendimento é de outro barbeiro.");
    if (viewer.role === "cliente" && a.clientId !== viewer.clientId) throw new UserError("Esse horário não é seu.");
    return a;
  };
  const checkSlot = (pro: Data["professionals"][number] & { workHours?: unknown }, start: number, durationMin: number) => {
    const problem = slotProblem(pro.id, start, durationMin, parseHours(pro.workHours), d.blocks, appts);
    if (problem && (viewer.role === "cliente" || !problem.startsWith("Fora do expediente"))) throw new UserError(`${pro.name}: ${problem}`);
  };
  const markPaid = async (c: Row) => {
    await db.collection("charges").doc(c.id).update({ status: "pago", paidAt: now.toISOString() });
    const x = d.subscriptions.find((s) => s.id === c.subscriptionId);
    if (x && x.renewsAt.slice(0, 10) === String(c.dueAt).slice(0, 10)) await db.collection("subscriptions").doc(x.id).update({ renewsAt: addMonth(x.renewsAt), lastPaidAt: now.toISOString() });
  };
  /** Mensagem automática do sistema (recibo, link do cartão). */
  const notify = async (clientId: string, text: string) => {
    const c = d.clients.find((x) => x.id === clientId);
    if (!c || !c.consent || c.optedOutAt) return;
    const id = `manual:${uuid()}`;
    await db.collection("messages").doc(id).set({ clientId, kind: "manual", dedupeKey: id, appointmentId: null, campaignId: null, ruleId: null, body: text, attachment: null,
      channel: "simulado", status: "enviada", sentAt: new Date(now.getTime() + 1000).toISOString(), reply: null, replyText: null, repliedAt: null });
  };
  type SubRow = Data["subscriptions"][number] & { payMode?: string; payUrl?: string | null; gatewaySubId?: string | null };
  const payCounter = async (x: SubRow, method: PayMethod) => {
    const plan = d.plans.find((p) => p.id === x.planId);
    const client = d.clients.find((c) => c.id === x.clientId);
    const until = renewAfterPayment(x, now.getTime(), addMonth);
    const cycle = d.charges.find((c) => c.subscriptionId === x.id && c.status === "pendente" && String(c.dueAt).slice(0, 10) === x.renewsAt.slice(0, 10));
    if (cycle) await db.collection("charges").doc(cycle.id).update({ status: "pago", paidAt: now.toISOString(), method });
    else await db.collection("charges").doc(uuid()).set({ clientId: x.clientId, subscriptionId: x.id, amountCents: plan?.priceCents ?? 0, description: `${plan?.name ?? "Plano"} · pago no balcão`,
      status: "pago", dueAt: x.renewsAt, paidAt: now.toISOString(), provider: "balcao", providerId: null, pixCode: null, payUrl: null, method, createdAt: now.toISOString() });
    await db.collection("subscriptions").doc(x.id).update({ renewsAt: until, lastPaidAt: now.toISOString() });
    if (plan && client) await notify(client.id, receiptMessage(client.name.split(" ")[0], plan.name, plan.priceCents, method, until));
  };
  const startCard = async (x: SubRow, cpfIn: unknown) => {
    if (!(await db.doc("crm/gateway").get()).exists) throw new UserError("Conecte o Asaas em Planos e cobranças → Cartão de crédito para receber no cartão.");
    const client = d.clients.find((c) => c.id === x.clientId) as (Client & { cpf?: string | null }) | undefined;
    const plan = d.plans.find((p) => p.id === x.planId);
    const cpf = String(cpfIn || client?.cpf || "").replace(/\D/g, "");
    if (!validCpf(cpf)) throw new UserError("Para cobrar no cartão, informe um CPF válido do cliente.");
    await db.collection("clients").doc(x.clientId).update({ cpf });
    const url = "#cartao-teste";
    await db.collection("subscriptions").doc(x.id).update({ payMode: "cartao", gatewaySubId: `sim_${x.id.slice(0, 8)}`, payUrl: url });
    if (plan && client) await notify(client.id, cardLinkMessage(client.name.split(" ")[0], plan.name, plan.priceCents, "https://www.asaas.com/i/exemplo (link de teste)"));
  };
  const message = async (clientId: string, kind: "manual" | "cliente") => {
    const id = `${kind}:${uuid()}`;
    const msg = String(body.body ?? "").trim().slice(0, 1000);
    if (!msg && !body.attachment) throw new UserError("Escreva uma mensagem ou anexe algo.");
    await db.collection("messages").doc(id).set({
      clientId, kind, dedupeKey: id, appointmentId: null, campaignId: null, ruleId: null,
      body: msg, attachment: body.attachment ? JSON.stringify(body.attachment) : null,
      channel: "simulado", status: "enviada", sentAt: now.toISOString(), reply: null, replyText: null, repliedAt: null,
    });
  };
  switch (action) {
    case "dados_exemplo": return seedDemo(db, d, now);
    case "reiniciar_exemplo": {
      for (const col of COLLECTIONS) {
        const ids = (await all(db, col)).map((r) => r.id);
        for (let i = 0; i < ids.length; i += 15) await Promise.all(ids.slice(i, i + 15).map((id) => db.collection(col).doc(id).delete()));
      }
      return seedDemo(db, { ...d, clients: [] }, now);
    }
    case "rodar_crm": return;
    case "salvar_config": {
      const { action: _a, _como, _comoId, ...values } = body;
      return db.doc("crm/settings").update(values);
    }
    case "novo_cliente": {
      const phone = String(body.phone ?? "").replace(/\D/g, "");
      if (!/^\d{10,13}$/.test(phone)) throw new UserError("Confira o WhatsApp com DDD.");
      return db.collection("clients").doc(uuid()).set({
        name: text(body.name, 120, "nome"), phone, birthday: body.birthday || null, email: emailOrNull(body.email),
        consent: body.consent === true, optedOutAt: null, createdAt: now.toISOString(),
      });
    }
    case "autorizacao_cliente":
      return db.collection("clients").doc(String(body.clientId)).update(body.consent ? { consent: true, optedOutAt: null } : { consent: false });
    case "email_cliente":
      return db.collection("clients").doc(String(body.clientId)).update({ email: emailOrNull(body.email) });
    case "novo_servico":
      return db.collection("services").doc(uuid()).set({ name: text(body.name, 80, "nome"), durationMin: Number(body.durationMin), priceCents: Number(body.priceCents) });
    case "novo_profissional":
      return db.collection("professionals").doc(uuid()).set({ name: text(body.name, 80, "nome"), commissionPct: Number(body.commissionPct ?? 40), email: emailOrNull(body.email) });
    case "equipe_barbeiro": {
      const pro = d.professionals.find((x) => x.id === body.professionalId);
      const email = emailOrNull(body.email);
      // Trocou o e-mail? A conta antiga perde o acesso (igual ao sistema).
      const changed = (pro?.email ?? null) !== email;
      return db.collection("professionals").doc(String(body.professionalId)).update({ commissionPct: Math.max(0, Math.min(100, Number(body.commissionPct))), email, ...(changed ? { userId: null } : {}) });
    }
    case "convidar_recepcao":
      return db.collection("members").doc(uuid()).set({ name: text(body.name, 80, "nome"), email: emailOrNull(body.email) ?? text(body.email, 200, "e-mail"), role: "recepcao", createdAt: now.toISOString() });
    case "remover_membro":
      return db.collection("members").doc(String(body.memberId)).delete();
    case "novo_agendamento": {
      if (viewer.role === "cliente" && body.clientId !== viewer.clientId) throw new UserError("Você só pode marcar horário para você.");
      if (viewer.role === "barbeiro" && body.professionalId !== viewer.professionalId) throw new UserError("Você só pode marcar na sua agenda.");
      const service = d.services.find((s) => s.id === body.serviceId);
      const pro = d.professionals.find((p) => p.id === body.professionalId);
      if (!service || !pro || !d.clients.some((c) => c.id === body.clientId)) throw new UserError("Cliente, serviço ou profissional não encontrado.");
      if (pro.removedAt) throw new UserError(`${pro.name} não faz mais parte da equipe.`);
      if (service.removedAt) throw new UserError(`${service.name} não é mais oferecido.`);
      const start = Date.parse(String(body.startsAt));
      if (Number.isNaN(start)) throw new UserError("Confira a data e a hora.");
      if (viewer.role === "cliente" && start < now.getTime() + 15 * 60_000) throw new UserError("Escolha um horário a partir de agora.");
      // Serviços a mais no mesmo atendimento (ex.: sobrancelha + risquinho), em sequência.
      const extraIds = [...new Set(Array.isArray(body.extraServiceIds) ? body.extraServiceIds.map(String) : [])].filter((x) => x !== service.id).slice(0, 5);
      const chain = [service, ...extraIds.map((x) => d.services.find((s) => s.id === x))];
      if (chain.some((x) => !x || x.removedAt)) throw new UserError("Um dos serviços escolhidos não é mais oferecido.");
      checkSlot(pro, start, chain.reduce((sum, x) => sum + x!.durationMin, 0));
      let at = start;
      for (const [i, x] of chain.entries()) {
        await db.collection("appointments").doc(uuid()).set({
          clientId: body.clientId, serviceId: x!.id, professionalId: pro.id, startsAt: new Date(at).toISOString(), status: "agendado",
          priceCents: i === 0 && viewer.role !== "cliente" && typeof body.priceCents === "number" ? body.priceCents : null,
          referencePhoto: i === 0 && body.referencePhoto ? JSON.stringify(body.referencePhoto) : null, createdAt: now.toISOString(),
        });
        at += x!.durationMin * 60_000;
      }
      return;
    }
    case "status_agendamento": {
      const a = myAppt(body.appointmentId);
      const set: Record<string, unknown> = { status: body.status };
      if (typeof body.priceCents === "number") set.priceCents = body.priceCents;
      if (body.status === "concluido") {
        if (body.usePlan) {
          const cov = coverage(String(a.clientId), String(a.serviceId), d.subscriptions, d.plans, appts, now.getTime());
          if (!cov?.covered) throw new UserError("O plano do cliente não cobre esse serviço agora.");
          Object.assign(set, { subscriptionId: cov.sub.id, priceCents: 0, paymentMethod: "plano" });
        } else if (typeof body.paymentMethod === "string") {
          set.paymentMethod = body.paymentMethod;
        }
      }
      return db.collection("appointments").doc(a.id).update(set);
    }
    case "valor_agendamento": {
      const a = myAppt(body.appointmentId);
      return db.collection("appointments").doc(a.id).update({ priceCents: Number(body.priceCents) });
    }
    case "cancelar_meu_horario": {
      const a = myAppt(body.appointmentId);
      if (!["agendado", "confirmado"].includes(String(a.status)) || Date.parse(String(a.startsAt)) < now.getTime()) throw new UserError("Esse horário não pode mais ser cancelado.");
      return db.collection("appointments").doc(a.id).update({ status: "cancelado" });
    }
    case "remover_profissional": {
      const pro = d.professionals.find((p) => p.id === body.professionalId);
      if (!pro) throw new UserError("Barbeiro não encontrado.");
      const future = appts.filter((a) => a.professionalId === pro.id && (a.status === "agendado" || a.status === "confirmado") && Date.parse(a.startsAt) > now.getTime()).length;
      if (future) throw new UserError(`${pro.name} ainda tem ${future} horário${future > 1 ? "s" : ""} marcado${future > 1 ? "s" : ""}. Passe para outro barbeiro ou cancele antes de remover.`);
      return db.collection("professionals").doc(pro.id).update({ removedAt: now.toISOString() });
    }
    case "reativar_profissional":
      return db.collection("professionals").doc(String(body.professionalId)).update({ removedAt: null });
    case "remover_servico":
      return db.collection("services").doc(String(body.serviceId)).update({ removedAt: now.toISOString() });
    case "reativar_servico":
      return db.collection("services").doc(String(body.serviceId)).update({ removedAt: null });
    case "nova_campanha": {
      const id = uuid();
      const campaign = { name: text(body.name, 80, "nome"), message: text(body.message, 600, "mensagem"), segment: body.segment as Segment };
      await db.collection("campaigns").doc(id).set({ ...campaign, createdAt: now.toISOString(), sentAt: null, recipients: 0 });
      const subscriberIds = new Set(d.subscriptions.filter((x) => subStatus(x, now.getTime()) !== "cancelado").map((x) => x.clientId));
      const planned = planCampaign({ id, ...campaign }, { shop: d.shop, clients: d.clients, appointments: appts, sentKeys: new Set(d.messages.map((m) => m.id)), now, subscriberIds });
      const sent = await deliver(db, d, planned, now);
      return db.collection("campaigns").doc(id).update({ sentAt: now.toISOString(), recipients: sent });
    }
    case "enviar_mensagem":
      if (!d.clients.some((c) => c.id === body.clientId)) throw new UserError("Cliente não encontrado.");
      return message(String(body.clientId), "manual");
    case "mensagem_cliente":
      return message(String(viewer.clientId), "cliente");
    case "responder": {
      const msg = d.messages.find((m) => m.id === body.messageId);
      if (!msg) throw new UserError("Mensagem não encontrada.");
      await db.collection("messages").doc(msg.id).update({ reply: body.reply, repliedAt: now.toISOString() });
      if (body.reply === "parar") return db.collection("clients").doc(String(msg.clientId)).update({ optedOutAt: now.toISOString() });
      const appt = msg.appointmentId && d.rawAppointments.find((a) => a.id === msg.appointmentId);
      if (appt && (appt.status === "agendado" || appt.status === "confirmado")) {
        return db.collection("appointments").doc(appt.id).update({ status: body.reply === "confirmar" ? "confirmado" : "cancelado" });
      }
      return;
    }
    case "nova_regra":
    case "editar_regra": {
      if (!(String(body.trigger) in TRIGGERS)) throw new UserError("Escolha quando a automação dispara.");
      const offset = Number(body.offset);
      if (!Number.isInteger(offset) || offset < 0 || offset > 365) throw new UserError("Confira o número de dias ou horas.");
      const values = {
        name: text(body.name, 80, "nome"), trigger: body.trigger, offset, serviceId: body.serviceId || null, professionalId: body.professionalId || null,
        message: text(body.message, 1000, "mensagem"), enabled: body.enabled === true,
      };
      if (action === "nova_regra") return db.collection("rules").doc(uuid()).set({ ...values, createdAt: now.toISOString() });
      return db.collection("rules").doc(String(body.ruleId)).update(values);
    }
    case "remover_regra":
      return db.collection("rules").doc(String(body.ruleId)).delete();
    case "novo_plano":
    case "editar_plano": {
      const serviceIds = Array.isArray(body.serviceIds) ? body.serviceIds.map(String) : [];
      const perks = (Array.isArray(body.perks) ? body.perks : []).map((t: unknown) => String(t).trim().slice(0, 120)).filter(Boolean).slice(0, 10);
      if (!serviceIds.length && !perks.length) throw new UserError("Coloque pelo menos um serviço ou escreva um benefício no plano.");
      const rawLimits = body.limits && typeof body.limits === "object" ? body.limits as Record<string, unknown> : null;
      const limits = rawLimits ? Object.fromEntries(serviceIds.map((id: string) => [id, rawLimits[id] == null ? null : Math.max(1, Math.min(100, Number(rawLimits[id])))])) : null;
      const values = {
        name: text(body.name, 80, "nome"), description: String(body.description ?? "").slice(0, 200), priceCents: Number(body.priceCents),
        serviceIds: JSON.stringify(serviceIds), quantity: body.quantity == null ? null : Number(body.quantity), discountPct: Number(body.discountPct ?? 0),
        limits: limits ? JSON.stringify(limits) : null, perks: JSON.stringify(perks),
      };
      if (action === "novo_plano") return db.collection("plans").doc(uuid()).set({ ...values, createdAt: now.toISOString() });
      return db.collection("plans").doc(String(body.planId)).update(values);
    }
    case "remover_plano":
      return db.collection("plans").doc(String(body.planId)).update({ removedAt: now.toISOString() });
    case "assinar_plano": {
      const clientId = viewer.role === "cliente" ? viewer.clientId : String(body.clientId ?? "");
      if (!clientId) throw new UserError("Escolha o cliente.");
      const p = d.plans.find((x) => x.id === body.planId);
      if (!p || p.removedAt) throw new UserError("Plano não encontrado.");
      if (d.subscriptions.some((x) => x.clientId === clientId && subStatus(x, now.getTime()) !== "cancelado")) throw new UserError("Esse cliente já tem um plano ativo.");
      const iso = now.toISOString();
      const mode = body.payMode === "cartao" ? "cartao" : "balcao";
      if (mode === "cartao" && !(await db.doc("crm/gateway").get()).exists) throw new UserError("A barbearia ainda não recebe cartão pelo app. Escolha pagar no balcão.");
      const subId = uuid();
      const row = { clientId, planId: p.id, startedAt: iso, renewsAt: addMonth(iso), lastPaidAt: null, status: "ativo", payMode: mode, gatewaySubId: null, payUrl: null };
      if (mode === "cartao") {
        const cpf = String(body.cpf ?? "").replace(/\D/g, "");
        if (!validCpf(cpf)) throw new UserError("Para cobrar no cartão, informe um CPF válido do cliente.");
        await db.collection("subscriptions").doc(subId).set(row);
        return startCard({ id: subId, ...row } as never, cpf);
      }
      await db.collection("subscriptions").doc(subId).set(row);
      if (viewer.role !== "cliente" && ["pix_balcao", "dinheiro", "cartao_maquininha"].includes(String(body.method))) await payCounter({ id: subId, ...row } as never, body.method as PayMethod);
      return;
    }
    case "assinatura_cartao": {
      const x = d.subscriptions.find((s) => s.id === body.subscriptionId) as SubRow | undefined;
      if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
      if (x.gatewaySubId) throw new UserError("Essa assinatura já está no cartão.");
      return startCard(x, body.cpf);
    }
    case "reenviar_link_cartao": {
      const x = d.subscriptions.find((s) => s.id === body.subscriptionId) as SubRow | undefined;
      if (!x?.gatewaySubId) throw new UserError("Essa assinatura não está no cartão.");
      const plan = d.plans.find((p) => p.id === x.planId); const client = d.clients.find((c) => c.id === x.clientId);
      if (plan && client) await notify(client.id, cardLinkMessage(client.name.split(" ")[0], plan.name, plan.priceCents, "https://www.asaas.com/i/exemplo (link de teste)"));
      return;
    }
    case "simular_cartao": {
      // Só no link de teste: faz de conta que o Asaas confirmou o pagamento no cartão.
      const x = d.subscriptions.find((s) => s.id === body.subscriptionId) as SubRow | undefined;
      if (!x || x.payMode !== "cartao") throw new UserError("Essa assinatura não está no cartão.");
      const plan = d.plans.find((p) => p.id === x.planId); const client = d.clients.find((c) => c.id === x.clientId);
      const until = renewAfterPayment(x, now.getTime(), addMonth);
      await db.collection("charges").doc(uuid()).set({ clientId: x.clientId, subscriptionId: x.id, amountCents: plan?.priceCents ?? 0, description: `${plan?.name ?? "Plano"} · cartão`,
        status: "pago", dueAt: x.renewsAt, paidAt: now.toISOString(), provider: "asaas", providerId: null, pixCode: null, payUrl: null, method: "cartao_online", createdAt: now.toISOString() });
      await db.collection("subscriptions").doc(x.id).update({ renewsAt: until, lastPaidAt: now.toISOString(), payUrl: null });
      if (plan && client) await notify(client.id, receiptMessage(client.name.split(" ")[0], plan.name, plan.priceCents, "cartao_online", until));
      return;
    }
    case "gateway_salvar":
      if (String(body.apiKey ?? "").trim().length < 6) throw new UserError("Cole a chave da API do Asaas.");
      return db.doc("crm/gateway").set({ env: body.env === "sandbox" ? "sandbox" : "producao", keyEnd: String(body.apiKey).trim().slice(-4) });
    case "gateway_desconectar":
      return db.doc("crm/gateway").delete();
    case "registrar_pagamento": {
      const x = d.subscriptions.find((s) => s.id === body.subscriptionId);
      if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
      return payCounter(x as SubRow, (["pix_balcao", "dinheiro", "cartao_maquininha"].includes(String(body.method)) ? body.method : "pix_balcao") as PayMethod);
    }
    case "salvar_expediente":
      return db.collection("professionals").doc(String(body.professionalId)).update({ workHours: JSON.stringify(body.hours ?? {}) });
    case "novo_bloqueio": {
      if (viewer.role === "barbeiro" && body.professionalId !== viewer.professionalId) throw new UserError("Você só pode bloquear a sua agenda.");
      if (Date.parse(String(body.endsAt)) <= Date.parse(String(body.startsAt))) throw new UserError("O fim precisa ser depois do começo.");
      return db.collection("blocks").doc(uuid()).set({ professionalId: body.professionalId, startsAt: body.startsAt, endsAt: body.endsAt, reason: String(body.reason ?? "").slice(0, 120), kind: body.kind === "folga" ? "folga" : "bloqueio", createdAt: now.toISOString() });
    }
    case "remover_bloqueio": {
      const b = d.blocks.find((x) => x.id === body.blockId);
      if (!b) throw new UserError("Bloqueio não encontrado.");
      if (viewer.role === "barbeiro" && b.professionalId !== viewer.professionalId) throw new UserError("Esse bloqueio é de outro barbeiro.");
      return db.collection("blocks").doc(b.id).delete();
    }
    case "nova_espera":
      return db.collection("waitlist").doc(uuid()).set({ clientId: body.clientId, serviceId: body.serviceId, professionalId: body.professionalId || null, day: body.day, fromTime: body.from, toTime: body.to, status: "ativo", createdAt: now.toISOString() });
    case "marcar_espera": {
      const w = d.waitlist.find((x) => x.id === body.entryId);
      if (!w || w.status !== "ativo") throw new UserError("Pedido da lista de espera não encontrado.");
      const service = d.services.find((x) => x.id === w.serviceId);
      const pro = d.professionals.find((x) => x.id === body.professionalId);
      if (!service || !pro) throw new UserError("Serviço ou barbeiro não encontrado.");
      checkSlot(pro, Date.parse(String(body.startsAt)), service.durationMin);
      await db.collection("appointments").doc(uuid()).set({ clientId: w.clientId, serviceId: service.id, professionalId: pro.id, startsAt: body.startsAt, status: "agendado", priceCents: null, createdAt: now.toISOString() });
      return db.collection("waitlist").doc(w.id).update({ status: "atendido" });
    }
    case "remover_espera":
      return db.collection("waitlist").doc(String(body.entryId)).update({ status: "cancelado" });
    case "novo_produto": {
      const pid = uuid();
      const stock = Math.max(0, Number(body.stock ?? 0));
      await db.collection("products").doc(pid).set({ name: text(body.name, 80, "nome"), priceCents: Number(body.priceCents), costCents: Number(body.costCents ?? 0), stock, minStock: Number(body.minStock ?? 0), createdAt: now.toISOString() });
      return db.collection("stockMoves").doc(uuid()).set({ productId: pid, kind: "entrada", qty: stock, unitCents: 0, costCents: Number(body.costCents ?? 0), clientId: null, appointmentId: null, professionalId: null, paymentMethod: null, at: now.toISOString() });
    }
    case "editar_produto":
      return db.collection("products").doc(String(body.productId)).update({ name: text(body.name, 80, "nome"), priceCents: Number(body.priceCents), costCents: Number(body.costCents ?? 0), minStock: Number(body.minStock ?? 0) });
    case "remover_produto":
      return db.collection("products").doc(String(body.productId)).update({ removedAt: now.toISOString() });
    case "entrada_estoque": {
      const p = d.products.find((x) => x.id === body.productId);
      if (!p) throw new UserError("Produto não encontrado.");
      const qty = Number(body.qty), cost = typeof body.costCents === "number" ? body.costCents : Number(p.costCents);
      await db.collection("products").doc(p.id).update({ stock: Number(p.stock) + qty, costCents: cost });
      return db.collection("stockMoves").doc(uuid()).set({ productId: p.id, kind: "entrada", qty, unitCents: 0, costCents: cost, clientId: null, appointmentId: null, professionalId: null, paymentMethod: null, at: now.toISOString() });
    }
    case "venda_produto": {
      const p = d.products.find((x) => x.id === body.productId);
      if (!p || p.removedAt) throw new UserError("Produto não encontrado.");
      const qty = Number(body.qty);
      if (Number(p.stock) < qty) throw new UserError(`Só tem ${p.stock} ${p.name} no estoque.`);
      let professionalId: unknown = viewer.role === "barbeiro" ? viewer.professionalId : null;
      let clientId: unknown = body.clientId ?? null;
      if (body.appointmentId) { const a = myAppt(body.appointmentId); professionalId = a.professionalId; clientId = a.clientId; }
      await db.collection("products").doc(p.id).update({ stock: Number(p.stock) - qty });
      return db.collection("stockMoves").doc(uuid()).set({ productId: p.id, kind: "venda", qty, unitCents: Number(p.priceCents), costCents: Number(p.costCents), clientId, appointmentId: body.appointmentId ?? null, professionalId, paymentMethod: body.paymentMethod ?? "pix", at: now.toISOString() });
    }
    case "salvar_cobranca":
      return db.doc("crm/settings").update({ billingEnabled: body.billingEnabled === true, billingDaysBefore: Number(body.billingDaysBefore ?? 3) });
    case "gerar_cobranca": {
      const x = subsWithPlan(d).find((s) => s.id === body.subscriptionId);
      const plan = x && d.plans.find((p) => p.id === x.planId);
      const client = x && d.clients.find((c) => c.id === x.clientId);
      if (!x || !plan || !client) throw new UserError("Assinatura não encontrada.");
      const id = uuid();
      const description = `${plan.name} · vence ${x.renewsAt.slice(0, 10).split("-").reverse().join("/")}`;
      await db.collection("charges").doc(id).set({ clientId: client.id, subscriptionId: x.id, amountCents: plan.priceCents, description, status: "pendente", dueAt: x.renewsAt, paidAt: null,
        provider: "balcao", providerId: null, pixCode: null, payUrl: null, method: null, createdAt: now.toISOString() });
      return notify(client.id, counterReminder(client.name.split(" ")[0], plan.name, plan.priceCents, x.renewsAt, d.shop.name));
    }
    case "simular_pagamento": {
      const c = d.charges.find((x) => x.id === body.chargeId);
      if (!c || c.status !== "pendente") throw new UserError("Cobrança não está pendente.");
      return markPaid(c);
    }
    case "cancelar_cobranca":
      return db.collection("charges").doc(String(body.chargeId)).update({ status: "cancelado" });
    // WhatsApp: no link de teste a conexão é simulada (a página não fala com o servidor de WhatsApp).
    case "whatsapp_salvar":
      text(body.instanceId, 120, "ID da instância");
      return db.doc("crm/whatsapp").set({ status: "aguardando", polls: 0, phone: null, connectedAt: null });
    case "tema_salvar": {
      const color = body.color === null ? null : normalizeHex(body.color);
      if (body.color !== null && !color) throw new UserError("Cor inválida.");
      return db.doc("crm/shop").update({ themeColor: color === DEFAULT_COLOR ? null : color });
    }
    case "whatsapp_conectar":
      return db.doc("crm/whatsapp").set({ status: "aguardando", polls: 0, phone: null, connectedAt: null });
    case "whatsapp_status":
    case "whatsapp_reenviar":
      return;
    case "whatsapp_desconectar":
      return db.doc("crm/whatsapp").set({ status: "desconectado", polls: 0, phone: null, connectedAt: null });
    case "whatsapp_teste":
      if (((await db.doc("crm/whatsapp").get()).data()?.status) !== "conectado") throw new UserError("Conecte o WhatsApp antes de testar.");
      return;
    case "cancelar_assinatura":
      return db.collection("subscriptions").doc(String(body.subscriptionId)).update({ status: "cancelado" });
    default: throw new UserError("Ação desconhecida.");
  }
}

/** QR de demonstração (não conecta nada de verdade). */
function fakeQr() {
  const n = 29, cell = 8;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const finder = (x: number, y: number) => [[0, 0], [n - 7, 0], [0, n - 7]].some(([fx, fy]) => x >= fx && x < fx + 7 && y >= fy && y < fy + 7);
  let rects = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let on = rnd() > 0.52;
    for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      if (x >= fx && x < fx + 7 && y >= fy && y < fy + 7) {
        const dx = x - fx, dy = y - fy;
        on = dx === 0 || dy === 0 || dx === 6 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
      }
    }
    if (on || (finder(x, y) && false)) rects += `<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 ${n * cell + 16} ${n * cell + 16}"><rect x="-8" y="-8" width="100%" height="100%" fill="#fff"/><g fill="#111">${rects}</g></svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/api/painel/arquivo")) {
    // Arquivos das conversas: no link de teste ficam no espaço de arquivos da página.
    const assets = await assetsPromise;
    const file = init?.body instanceof FormData ? init.body.get("file") : null;
    if (!assets) return json({ error: "Abra este link logado na sua conta do Claude para enviar arquivos." }, 503);
    if (!(file instanceof File)) return json({ error: "Nenhum arquivo enviado." }, 400);
    if (file.size > 20 * 1024 * 1024) return json({ error: "O arquivo passa de 20 MB." }, 413);
    try {
      const up = await assets.upload(file);
      return json({ url: up.url, name: file.name, size: file.size, mime: file.type || up.contentType });
    } catch {
      return json({ error: "Esse tipo de arquivo não pode ser enviado aqui." }, 415);
    }
  }
  if (url.includes("/api/whatsapp/conexao")) {
    const db = await dbPromise;
    if (!db) return json({ error: "Abra este link logado na sua conta do Claude." }, 503);
    const ref = db.doc("crm/whatsapp");
    const wa = (await ref.get()).data();
    if (!wa) return json({ connection: null });
    const conn = (s: Record<string, unknown>) => ({ provider: "simulado", instanceId: "teste…", status: s.status, phone: s.phone ?? null, lastError: null, connectedAt: s.connectedAt ?? null });
    if ((init?.method ?? "GET").toUpperCase() === "POST") return json({ code: "BMK4-7Q2X" });
    if (wa.status === "conectado") return json({ connection: conn(wa) });
    // Simulação: na segunda checagem (uns 15 segundos depois) o "celular" lê o QR.
    const polls = Number(wa.polls ?? 0) + 1;
    if (polls >= 2) {
      const next = { status: "conectado", polls, phone: "(11) 90000-0000 · simulação", connectedAt: new Date().toISOString() };
      await ref.set(next);
      return json({ connection: conn(next) });
    }
    await ref.update({ polls, status: "aguardando" });
    return json({ connection: conn(wa), qr: fakeQr() });
  }
  if (url.includes("/api/admin")) {
    const db = await dbPromise;
    if (!db) return json({ error: "Abra este link logado na sua conta do Claude." }, 503);
    try {
      const body = (init?.method ?? "GET").toUpperCase() === "POST" ? JSON.parse(String(init?.body ?? "{}")) : {};
      return json(await adminApi(db, (init?.method ?? "GET").toUpperCase(), body));
    } catch (error) {
      if (error instanceof AuthFail) return json({ error: error.message }, error.status);
      if (error instanceof UserError) return json({ error: error.message }, 400);
      console.error(error);
      return json({ error: "Algo deu errado. Tente novamente." }, 500);
    }
  }
  if (url.includes("/api/auth/")) {
    const db = await dbPromise;
    if (!db) return json({ error: "Abra este link logado na sua conta do Claude." }, 503);
    try {
      return json(await authApi(db, url, (init?.method ?? "GET").toUpperCase(), JSON.parse(String(init?.body ?? "{}"))));
    } catch (error) {
      if (error instanceof AuthFail) return json({ error: error.message }, error.status);
      if (error instanceof UserError) return json({ error: error.message }, 400);
      console.error(error);
      return json({ error: "Algo deu errado. Tente novamente." }, 500);
    }
  }
  if (!url.includes("/api/painel")) return realFetch(input, init);
  const db = await dbPromise;
  const user = await userPromise;
  if (!db) return json({ error: "Abra este link logado na sua conta do Claude para usar o painel." }, 503);
  try {
    // Quem está logado decide a área, igual ao sistema. Só o dono pode usar "Ver como".
    const who = await whoIsLogged(db);
    if (!who) {
      const sess = getSess();
      const shop = (await db.doc("crm/shop").get()).data();
      if (sess && sess.kind !== "suporte" && shop?.blockedAt) return json({ shop: null, blocked: true });
      return json({ error: "Faça login para acessar o painel." }, 401);
    }
    let viewer: Viewer = who;
    if ((init?.method ?? "GET").toUpperCase() === "POST") {
      if (!((await user?.isOwner().catch(() => false)) ?? false)) return json({ error: "Só o dono deste link de teste pode fazer alterações." }, 403);
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (who.role === "dono") viewer = viewerFrom(body._como, body._comoId);
      await handle(db, body, viewer);
    } else if (who.role === "dono") {
      const q = new URLSearchParams(url.split("?")[1] ?? "");
      viewer = viewerFrom(q.get("como"), q.get("comoId"));
    }
    const sess = getSess();
    const u = sess?.kind === "equipe" ? (await loadAuth(db)).users.find((x) => x.id === sess.userId) : undefined;
    const st = await state(db, viewer, who.role, u ? { name: u.name, email: u.email } : null) as Record<string, unknown>;
    if (sess?.kind === "suporte" && st.shop) {
      const shop = st.shop as { name: string; blockedAt?: string | null };
      st.support = { shopName: shop.name, blocked: !!shop.blockedAt };
    }
    return json(st);
  } catch (error) {
    if (error instanceof UserError) return json({ error: error.message }, 400);
    console.error(error);
    return json({ error: "Algo deu errado. Tente novamente." }, 500);
  }
};


// ---------------------------------------------------------------------------
// Login no link de teste: as mesmas telas e regras do sistema (dono cria a
// conta, equipe entra por convite, cliente com WhatsApp + código). As contas
// ficam no banco da página; quem está logado fica só nesta aba do navegador.
// ---------------------------------------------------------------------------
class AuthFail extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
type TUser = { id: string; email: string; name: string; hash: string; owner: boolean; createdAt: string };
type TInvite = { token: string; role: "recepcao" | "barbeiro" | "dono"; refId: string; email: string; name: string; expiresAt: string; usedAt: string | null };
type TCode = { phone: string; code: string; expiresAt: string; tries: number; usedAt: string | null; createdAt: string };
type Auth = { users: TUser[]; invites: TInvite[]; codes: TCode[] };
type Sess = { kind: "equipe"; userId: string } | { kind: "cliente"; clientId: string } | { kind: "suporte" };

const bus = new EventTarget();
const SESS_KEY = "bm_teste_sessao";
let memSess: Sess | null = null;
function getSess(): Sess | null {
  try { const raw = sessionStorage.getItem(SESS_KEY); return raw ? JSON.parse(raw) as Sess : memSess; } catch { return memSess; }
}
function setSess(next: Sess | null) {
  memSess = next;
  try { if (next) sessionStorage.setItem(SESS_KEY, JSON.stringify(next)); else sessionStorage.removeItem(SESS_KEY); } catch { /* aba privada: fica só na memória */ }
  bus.dispatchEvent(new Event("change"));
}
async function loadAuth(db: Db): Promise<Auth> {
  const a = (await db.doc("crm/auth").get()).data() as Partial<Auth> | undefined;
  return { users: a?.users ?? [], invites: a?.invites ?? [], codes: (a?.codes ?? []).slice(-50) };
}
const saveAuth = (db: Db, a: Auth) => db.doc("crm/auth").set(a as unknown as Record<string, unknown>);
const ROLE_NAME = { recepcao: "Recepção", barbeiro: "Barbeiro", dono: "Dono" } as const;
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const field = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const mailOk = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

/** Igual ao accessFor do servidor: o papel vem do cadastro, nunca de uma escolha na tela. */
async function whoIsLogged(db: Db): Promise<Viewer | null> {
  const sess = getSess();
  if (!sess) return null;
  const d = await loadAll(db);
  if (sess.kind === "suporte") return d ? { role: "dono" } : null;
  if (!d || (d.shop as { blockedAt?: string | null }).blockedAt) return null;
  if (sess.kind === "cliente") return d.clients.some((c) => c.id === sess.clientId) ? { role: "cliente", clientId: sess.clientId } : null;
  const auth = await loadAuth(db);
  const u = auth.users.find((x) => x.id === sess.userId);
  if (!u) return null;
  if (u.owner) return { role: "dono" };
  if (d.members.some((m) => m.userId === u.id)) return { role: "recepcao" };
  const pro = d.professionals.find((p) => (p as { userId?: string }).userId === u.id && !p.removedAt);
  return pro ? { role: "barbeiro", professionalId: pro.id } : null;
}

async function authApi(db: Db, url: string, method: string, body: Record<string, unknown>) {
  const q = new URLSearchParams(url.split("?")[1] ?? "");
  const auth = await loadAuth(db);
  const d = await loadAll(db);
  const now = Date.now();

  if (url.includes("/api/auth/equipe")) {
    const acao = field(body.acao, 20);
    if (acao === "sair") { setSess(null); return { ok: true }; }
    const email = field(body.email).toLowerCase(), senha = String(body.senha ?? "");
    if (acao === "entrar") {
      const u = auth.users.find((x) => x.email === email);
      if (!u || !(await verifyPassword(senha, u.hash))) throw new AuthFail("E-mail ou senha incorretos.", 401);
      setSess({ kind: "equipe", userId: u.id });
      return { ok: true };
    }
    if (acao === "cadastro") throw new AuthFail("O acesso das barbearias é liberado pela Barbermark. Fale com a gente para contratar.", 403);
    throw new AuthFail("Ação inválida.");
  }

  if (url.includes("/api/auth/convite")) {
    if (method === "PUT") {
      const who = await whoIsLogged(db);
      if (who?.role !== "dono" || !d) throw new AuthFail("Só o dono convida a equipe.", 403);
      const role = body.role === "recepcao" ? "recepcao" : body.role === "barbeiro" ? "barbeiro" : null;
      if (!role) throw new AuthFail("Escolha recepção ou barbeiro.");
      const ref = role === "recepcao" ? d.members.find((m) => m.id === body.refId) : d.professionals.find((p) => p.id === body.refId && !p.removedAt);
      if (!ref) throw new AuthFail("Pessoa não encontrada na equipe.");
      const email = String(ref.email ?? "").toLowerCase();
      if (!email) throw new AuthFail("Cadastre o e-mail dessa pessoa antes de mandar o convite.");
      const token = hex(16);
      const invites = auth.invites.map((i) => i.refId === ref.id && !i.usedAt ? { ...i, usedAt: new Date(now).toISOString() } : i);
      invites.push({ token, role, refId: ref.id, email, name: String(ref.name), expiresAt: new Date(now + 7 * 86_400_000).toISOString(), usedAt: null });
      await saveAuth(db, { ...auth, invites: invites.slice(-40) });
      bus.dispatchEvent(new Event("change"));
      return { link: navUrl(`/convite/${token}`), name: ref.name, email, role: ROLE_NAME[role] };
    }
    const token = method === "GET" ? q.get("t") ?? "" : field(body.t, 80);
    const inv = auth.invites.find((i) => i.token === token && !i.usedAt && Date.parse(i.expiresAt) > now);
    if (!inv || !d) throw new AuthFail("Esse convite não vale mais. Peça um novo para o dono da barbearia.", 404);
    const existing = auth.users.find((u) => u.email === inv.email);
    if (method === "GET") return { shop: d.shop.name, role: ROLE_NAME[inv.role], name: inv.name, email: inv.email, hasAccount: !!existing, owner: inv.role === "dono" };
    const senha = String(body.senha ?? "");
    let u = existing;
    const problem = passwordProblem(senha);
    if (problem) throw new AuthFail(problem);
    if (u) {
      if (u.owner && inv.role !== "dono") throw new AuthFail("Esse e-mail é o do dono. Use outro e-mail para a equipe.");
      u = { ...u, hash: await hashPassword(senha, 20_000) }; // link novo = senha nova
    } else {
      u = { id: uuid(), email: inv.email, name: field(body.nome, 80) || inv.name, hash: await hashPassword(senha, 20_000), owner: false, createdAt: new Date(now).toISOString() };
    }
    const users = existing ? auth.users.map((x) => x.id === u.id ? u : x) : [...auth.users, u];
    await saveAuth(db, { ...auth, users, invites: auth.invites.map((i) => i.token === inv.token ? { ...i, usedAt: new Date(now).toISOString() } : i) });
    if (inv.role === "dono") {
      const owner = auth.users.find((x) => x.owner);
      if (owner && owner.id !== u.id) throw new AuthFail("Esse convite não vale mais.", 404);
      u = { ...u, owner: true };
      const next = { ...auth, users: users.map((x) => x.id === u!.id ? u! : x), invites: auth.invites.map((i) => i.token === inv.token ? { ...i, usedAt: new Date(now).toISOString() } : i) };
      await saveAuth(db, next);
      setSess({ kind: "equipe", userId: u.id });
      return { ok: true };
    }
    await db.collection(inv.role === "recepcao" ? "members" : "professionals").doc(inv.refId).update({ userId: u.id });
    setSess({ kind: "equipe", userId: u.id });
    return { ok: true };
  }

  // Cliente: link da barbearia + WhatsApp + código
  if (!d) throw new AuthFail("Barbearia não encontrada. Confira o link.", 404);
  const slug = slugify(d.shop.name);
  if (method === "GET") {
    const busca = (q.get("busca") ?? "").trim().toLowerCase();
    if (q.has("busca")) return { shops: busca.length >= 3 && d.shop.name.toLowerCase().includes(busca) ? [{ name: d.shop.name, slug }] : [] };
    if (q.get("b") !== slug) throw new AuthFail("Barbearia não encontrada. Confira o link.", 404);
    return { name: d.shop.name, slug, ready: true, themeColor: (d.shop as { themeColor?: string | null }).themeColor ?? null };
  }
  if (body.b !== slug) throw new AuthFail("Barbearia não encontrada. Confira o link.", 404);
  const phone = String(body.telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (phone.length < 10 || phone.length > 11) throw new AuthFail("Digite seu WhatsApp com DDD.");
  const known = d.clients.find((c) => samePhone(c.phone, phone));
  if (body.acao === "codigo") {
    const last = [...auth.codes].reverse().find((c) => c.phone === phone);
    if (last && now - Date.parse(last.createdAt) < 20_000) throw new AuthFail("Espere alguns segundos para pedir outro código.", 429);
    const code = sixDigits();
    await saveAuth(db, { ...auth, codes: [...auth.codes, { phone, code, expiresAt: new Date(now + 10 * 60_000).toISOString(), tries: 0, usedAt: null, createdAt: new Date(now).toISOString() }] });
    bus.dispatchEvent(new Event("change"));
    return { sent: true, novo: !known, devCode: code };
  }
  if (body.acao === "confirmar") {
    const codes = auth.codes;
    const c = [...codes].reverse().find((x) => x.phone === phone && !x.usedAt && Date.parse(x.expiresAt) > now);
    if (!c) throw new AuthFail("O código venceu. Peça outro.");
    if (c.tries >= 5) throw new AuthFail("Muitas tentativas. Peça outro código.", 429);
    if (c.code !== field(body.codigo, 6)) {
      c.tries++; await saveAuth(db, { ...auth, codes });
      throw new AuthFail("Código errado. Confira no WhatsApp.");
    }
    c.usedAt = new Date(now).toISOString();
    let clientId = known?.id;
    if (!clientId) {
      const nome = field(body.nome, 80);
      if (nome.length < 2) throw new AuthFail("Digite seu nome.");
      clientId = uuid();
      await db.collection("clients").doc(clientId).set({ name: nome, phone, birthday: null, email: null, consent: body.aceita !== false, optedOutAt: null, createdAt: new Date(now).toISOString() });
    }
    await saveAuth(db, { ...auth, codes });
    setSess({ kind: "cliente", clientId });
    return { ok: true };
  }
  throw new AuthFail("Ação inválida.");
}

/** Painel Barbermark no link de teste: aqui só cabe uma barbearia (a do exemplo). */
async function adminApi(db: Db, method: string, body: Record<string, unknown>) {
  const auth = await loadAuth(db);
  const d = await loadAll(db);
  const now = Date.now();
  const owner = auth.users.find((u) => u.owner);
  const pendingInv = [...auth.invites].reverse().find((i) => i.role === "dono" && !i.usedAt && Date.parse(i.expiresAt) > now);
  const shops = () => d && (owner || pendingInv) ? [{
    id: "main", name: d.shop.name, slug: slugify(d.shop.name), createdAt: (d.shop as { createdAt?: string }).createdAt ?? new Date(now).toISOString(),
    blockedAt: (d.shop as { blockedAt?: string | null }).blockedAt ?? null,
    owner: owner ? { name: owner.name, email: owner.email } : null,
    pending: owner ? null : { email: pendingInv?.email ?? null, name: pendingInv?.name ?? null, expiresAt: pendingInv?.expiresAt ?? null },
    clients: d.clients.length, team: d.professionals.filter((x) => !x.removedAt).length,
  }] : [];
  if (method === "GET") return { me: { name: "Fundador (teste)", email: "" }, shops: shops() };
  const acao = field(body.acao, 30);
  const ownerInvite = async (email: string, name: string) => {
    const token = hex(16);
    const invites = auth.invites.map((i) => i.role === "dono" && !i.usedAt ? { ...i, usedAt: new Date(now).toISOString() } : i);
    invites.push({ token, role: "dono", refId: "main", email, name, expiresAt: new Date(now + 7 * 86_400_000).toISOString(), usedAt: null });
    auth.invites = invites.slice(-40);
    bus.dispatchEvent(new Event("change"));
    return navUrl(`/convite/${token}`);
  };
  if (acao === "nova_barbearia") {
    if (owner || pendingInv) throw new AuthFail('No link de teste só cabe uma barbearia. Para começar de novo, toque em "Modo teste" e depois em "Apagar contas de teste".', 409);
    const name = field(body.barbearia, 80), dono = field(body.dono, 80), email = field(body.email).toLowerCase(), senha = String(body.senha ?? "");
    if (name.length < 2) throw new AuthFail("Digite o nome da barbearia.");
    if (dono.length < 2) throw new AuthFail("Digite o nome do dono.");
    if (!mailOk(email)) throw new AuthFail("Digite o e-mail do dono.");
    if (auth.users.some((u) => u.email === email)) throw new AuthFail("Esse e-mail já tem acesso a uma barbearia. Use outro e-mail para o dono.", 409);
    if (senha) { const weak = passwordProblem(senha); if (weak) throw new AuthFail(weak); }
    if (d) await db.doc("crm/shop").update({ name, blockedAt: null });
    else await handle(db, { action: "criar_barbearia", name }, { role: "dono" });
    let link: string | null = null;
    if (senha) auth.users.push({ id: uuid(), email, name: dono, hash: await hashPassword(senha, 20_000), owner: true, createdAt: new Date(now).toISOString() });
    else link = await ownerInvite(email, dono);
    await saveAuth(db, auth);
    const fresh = await adminApi(db, "GET", {}) as { shops: unknown[] };
    return { link, login: senha ? { url: navUrl("/entrar"), email } : null, shops: fresh.shops };
  }
  if (!d) throw new AuthFail("Barbearia não encontrada.", 404);
  if (acao === "link_dono") {
    const email = owner?.email ?? pendingInv?.email, name = owner?.name ?? pendingInv?.name ?? "";
    if (!email) throw new AuthFail("Essa barbearia não tem e-mail do dono.");
    const link = await ownerInvite(email, name);
    await saveAuth(db, auth);
    return { link, shops: shops() };
  }
  if (acao === "senha_dono") {
    if (!owner) throw new AuthFail("O dono ainda não criou a conta. Mande o link de acesso para ele.");
    const senha = String(body.senha ?? ""), weak = passwordProblem(senha);
    if (weak) throw new AuthFail(weak);
    owner.hash = await hashPassword(senha, 20_000);
    await saveAuth(db, auth);
    return { login: { url: navUrl("/entrar"), email: owner.email }, shops: shops() };
  }
  if (acao === "bloquear") {
    await db.doc("crm/shop").update({ blockedAt: body.bloquear === true ? new Date(now).toISOString() : null });
    const fresh = await adminApi(db, "GET", {}) as { shops: unknown[] };
    bus.dispatchEvent(new Event("change"));
    return { shops: fresh.shops };
  }
  if (acao === "suporte") { setSess({ kind: "suporte" }); return { ok: true, shop: d.shop.name }; }
  if (acao === "sair_suporte") { setSess(null); return { ok: true }; }
  throw new AuthFail("Ação desconhecida.");
}

// Rotas no "#": a página é uma só, mas as telas são as mesmas do site.
const readPath = () => { const h = location.hash.replace(/^#/, ""); return h.startsWith("/") ? h : "/"; };
const navUrl = (path: string) => `${location.href.split("#")[0]}#${path}`;
(globalThis as { __bmNav?: unknown }).__bmNav = {
  go: (path: string) => { if (readPath() === path) bus.dispatchEvent(new Event("nav")); else location.hash = path; },
  path: readPath,
  url: navUrl,
};

function App() {
  const [path, setPath] = useState(readPath);
  const [n, setN] = useState(0);
  useEffect(() => {
    const f = () => { setPath(readPath()); setN((x) => x + 1); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", f); bus.addEventListener("nav", f);
    return () => { window.removeEventListener("hashchange", f); bus.removeEventListener("nav", f); };
  }, []);
  // O link do fundador abre direto no Painel Barbermark (globalThis.__bmHome = "/admin").
  const home = (globalThis as { __bmHome?: string }).__bmHome;
  const p = path === "/" ? (home ?? (getSess() ? "/painel" : "/entrar")) : path;
  const page = p.startsWith("/admin") ? <Admin /> : p.startsWith("/entrar") ? <Entrar /> : p.startsWith("/criar-conta") ? <CriarConta />
    : p.startsWith("/convite/") ? <Convite /> : p.startsWith("/b/") ? <AppCliente /> : <Painel />;
  return <><Fragment key={n + p}>{page}</Fragment><TestKit /></>;
}

type Kit = { who: string; accounts: { id: string; name: string; email: string; label: string }[]; invites: TInvite[]; slug: string | null; lastCode: TCode | null };
async function loadKit(db: Db): Promise<Kit> {
  const [auth, d, viewer] = await Promise.all([loadAuth(db), loadAll(db), whoIsLogged(db)]);
  const label = (u: TUser) => {
    if (u.owner) return "Dono";
    if (d?.members.some((m) => m.userId === u.id)) return "Recepção";
    const pro = d?.professionals.find((x) => (x as { userId?: string }).userId === u.id && !x.removedAt);
    return pro ? `Barbeiro · ${pro.name}` : "sem acesso (removido)";
  };
  const sess = getSess();
  let who = "Ninguém logado nesta aba";
  if (sess?.kind === "equipe") { const u = auth.users.find((x) => x.id === sess.userId); if (u && viewer) who = `${u.name} · ${label(u)}`; }
  if (sess?.kind === "suporte") who = "Fundador · modo suporte";
  if (sess?.kind === "cliente" && viewer) who = `${d?.clients.find((c) => c.id === sess.clientId)?.name ?? "Cliente"} · Cliente`;
  const now = Date.now();
  return {
    who, accounts: auth.users.map((u) => ({ id: u.id, name: u.name, email: u.email, label: label(u) })),
    invites: auth.invites.filter((i) => !i.usedAt && Date.parse(i.expiresAt) > now).reverse(),
    slug: d ? slugify(d.shop.name) : null,
    lastCode: [...auth.codes].reverse().find((c) => !c.usedAt && Date.parse(c.expiresAt) > now) ?? null,
  };
}

/** Atalhos só do link de teste: num só aparelho dá para fazer o papel de todo mundo. */
function TestKit() {
  const [open, setOpen] = useState(false);
  const [kit, setKit] = useState<Kit | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = async () => { const db = await dbPromise; if (db && alive) setKit(await loadKit(db)); };
    refresh();
    bus.addEventListener("change", refresh); window.addEventListener("hashchange", refresh);
    return () => { alive = false; bus.removeEventListener("change", refresh); window.removeEventListener("hashchange", refresh); };
  }, []);
  const goTo = (path: string) => { setOpen(false); (globalThis as unknown as { __bmNav: { go(p: string): void } }).__bmNav.go(path); };
  const loginAs = (userId: string) => { setSess({ kind: "equipe", userId }); goTo("/painel"); };
  const wipe = async () => {
    const db = await dbPromise; if (!db) return;
    const d = await loadAll(db);
    await saveAuth(db, { users: [], invites: [], codes: [] });
    if (d) {
      await Promise.all(d.members.filter((m) => m.userId).map((m) => db.collection("members").doc(m.id).update({ userId: null })));
      await Promise.all(d.professionals.filter((x) => (x as { userId?: string }).userId).map((x) => db.collection("professionals").doc(x.id).update({ userId: null })));
    }
    await db.doc("crm/shop").update({ blockedAt: null });
    setSess(null); goTo("/admin");
  };
  return <div className={"tk" + (open ? " open" : "")}>
    {open && <div className="tk-panel" role="dialog" aria-label="Modo teste">
      <div className="tk-head"><b>Modo teste</b><button type="button" className="pn-icon-btn sm" aria-label="Fechar" onClick={() => setOpen(false)}><Icon name="x" /></button></div>
      <p className="tk-who"><Icon name="lock" /> {kit?.who ?? "…"}</p>
      <ol className="tk-steps">
        <li>No <b>Painel Barbermark</b> (o seu, de fundador), crie a barbearia e o acesso do dono.</li>
        <li>Entre como dono com o e-mail e a senha que você definiu.</li>
        <li>Em <b>Serviços e equipe</b>, gere o link de acesso de um barbeiro ou da recepção.</li>
        <li>Abra o convite aqui embaixo e crie a senha: você cai na área daquela pessoa.</li>
        <li>Abra o <b>app do cliente</b> e entre com qualquer WhatsApp. O código aparece na tela.</li>
      </ol>
      {kit && kit.invites.length > 0 && <div className="tk-group"><small>Convites abertos</small>
        {kit.invites.map((i) => <button key={i.token} type="button" onClick={() => goTo(`/convite/${i.token}`)}>Abrir convite de {i.name} <em>{ROLE_NAME[i.role]}</em></button>)}
      </div>}
      {kit && kit.accounts.length > 0 && <div className="tk-group"><small>Contas criadas (entrar sem digitar a senha)</small>
        {kit.accounts.map((a) => <button key={a.id} type="button" onClick={() => loginAs(a.id)}>{a.name} <em>{a.label}</em></button>)}
      </div>}
      <div className="tk-group"><small>Telas</small>
        <button type="button" onClick={() => goTo("/entrar")}>Tela de login</button>
        <button type="button" onClick={() => goTo("/admin")}>Painel Barbermark (fundador)</button>
        {kit?.slug && <button type="button" onClick={() => goTo(`/b/${kit.slug}`)}>App do cliente</button>}
        <button type="button" onClick={() => goTo("/painel")}>Painel</button>
      </div>
      {kit?.lastCode && <p className="tk-code">Último código pedido: <b>{kit.lastCode.code}</b> ({kit.lastCode.phone})</p>}
      <div className="tk-foot">
        <button type="button" className="tk-btn" onClick={() => { setSess(null); goTo("/entrar"); }}>Sair</button>
        <button type="button" className="tk-btn danger" onClick={() => { if (confirm("Apagar todas as contas de teste? Os dados da barbearia continuam.")) wipe(); }}>Apagar contas de teste</button>
      </div>
    </div>}
    <button type="button" className="tk-fab" onClick={() => setOpen(!open)}><Icon name="bolt" /> Modo teste</button>
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
