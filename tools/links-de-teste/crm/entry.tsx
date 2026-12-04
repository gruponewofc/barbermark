// Painel do CRM Barbermark em versão de teste, publicado como página do Claude.
// É o mesmo painel (app/painel/page.tsx), o mesmo motor de regras
// (lib/crm/engine.ts) e as mesmas permissões (lib/crm/access.ts) do sistema.
// A diferença: em vez do servidor (/api/painel), as ações rodam aqui no
// navegador e os dados ficam no banco desta página. O dono do link usa
// "Ver como" para testar as áreas da recepção, do barbeiro e do cliente.
import { createRoot } from "react-dom/client";
import Painel from "/home/user/barbermark/app/painel/page";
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

async function state(db: Db, viewer: Viewer) {
  let d = await loadAll(db);
  if (!d) return { shop: null };
  if (await runAutomations(db, d)) d = (await loadAll(db))!;
  const wa = (await db.doc("crm/whatsapp").get()).data() ?? null;
  const whatsapp = wa && (viewer.role === "dono" || viewer.role === "recepcao") ? { provider: "simulado", instanceId: "teste…", status: String(wa.status), phone: (wa.phone as string) ?? null, lastError: null, connectedAt: (wa.connectedAt as string) ?? null } : null;
  const gw = (await db.doc("crm/gateway").get()).data() ?? null;
  const gateway = gw && viewer.role === "dono" ? { provider: "simulado", env: String(gw.env), webhookOk: true, lastError: null, keyEnd: String(gw.keyEnd) } : null;
  return { ...scope(dashboard(d) as unknown as Parameters<typeof scope>[0], viewer), realRole: "dono", whatsapp, gateway, cardEnabled: !!gw };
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
    case "equipe_barbeiro":
      return db.collection("professionals").doc(String(body.professionalId)).update({ commissionPct: Math.max(0, Math.min(100, Number(body.commissionPct))), email: emailOrNull(body.email) });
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
    // WhatsApp: no link de teste a conexão é simulada (a página não fala com a Z-API).
    case "whatsapp_salvar":
      text(body.instanceId, 120, "ID da instância");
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
  if (url.includes("/api/auth/equipe")) return json({ error: "No link de teste não tem login." }, 501);
  if (url.includes("/api/auth/convite")) {
    // Simulação: gera um link de exemplo (no app de verdade ele vale 7 dias).
    const body = JSON.parse(String(init?.body ?? "{}"));
    const token = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    return json({ link: `${location.origin}/convite/teste-${token}`, role: body.role });
  }
  if (!url.includes("/api/painel")) return realFetch(input, init);
  const db = await dbPromise;
  const user = await userPromise;
  if (!db) return json({ error: "Abra este link logado na sua conta do Claude para usar o painel." }, 503);
  try {
    let viewer: Viewer;
    if ((init?.method ?? "GET").toUpperCase() === "POST") {
      if (!((await user?.isOwner().catch(() => false)) ?? false)) return json({ error: "Só o dono deste link de teste pode fazer alterações." }, 403);
      const body = JSON.parse(String(init?.body ?? "{}"));
      viewer = viewerFrom(body._como, body._comoId);
      await handle(db, body, viewer);
    } else {
      const q = new URLSearchParams(url.split("?")[1] ?? "");
      viewer = viewerFrom(q.get("como"), q.get("comoId"));
    }
    return json(await state(db, viewer));
  } catch (error) {
    if (error instanceof UserError) return json({ error: error.message }, 400);
    console.error(error);
    return json({ error: "Algo deu errado. Tente novamente." }, 500);
  }
};

createRoot(document.getElementById("root")!).render(<Painel />);
