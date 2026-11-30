// Painel do CRM Barbermark em versão de teste, publicado como página do Claude.
// É o mesmo painel (app/painel/page.tsx), o mesmo motor de regras
// (lib/crm/engine.ts) e as mesmas permissões (lib/crm/access.ts) do sistema.
// A diferença: em vez do servidor (/api/painel), as ações rodam aqui no
// navegador e os dados ficam no banco desta página. O dono do link usa
// "Ver como" para testar as áreas da recepção, do barbeiro e do cliente.
import { createRoot } from "react-dom/client";
import Painel from "/home/user/barbermark/app/painel/page";
import { addMonth, can, coverage, scope, subStatus, type Role, type Viewer } from "/home/user/barbermark/lib/crm/access";
import { buildDemo } from "/home/user/barbermark/lib/crm/demo";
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
const COLLECTIONS = ["clients", "services", "professionals", "appointments", "messages", "campaigns", "plans", "subscriptions", "rules", "members"] as const;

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
};

async function loadAll(db: Db): Promise<Data | null> {
  const [shopSnap, settingsSnap] = await Promise.all([db.doc("crm/shop").get(), db.doc("crm/settings").get()]);
  if (!shopSnap.exists) return null;
  const rows = await Promise.all(COLLECTIONS.map((n) => all(db, n)));
  const by = Object.fromEntries(COLLECTIONS.map((n, i) => [n, rows[i]])) as Record<typeof COLLECTIONS[number], Row[]>;
  return {
    shop: shopSnap.data() as Shop, settings: settingsSnap.data() as Settings,
    clients: by.clients as unknown as Data["clients"], services: by.services as unknown as Data["services"],
    professionals: (by.professionals as unknown as Data["professionals"]).map((p) => ({ commissionPct: 40, ...p })),
    rawAppointments: by.appointments, messages: by.messages, campaigns: by.campaigns,
    plans: by.plans.map((p) => ({ ...p, serviceIds: typeof p.serviceIds === "string" ? JSON.parse(p.serviceIds) : p.serviceIds })) as unknown as Data["plans"],
    subscriptions: by.subscriptions as unknown as Data["subscriptions"],
    rules: by.rules as unknown as Rule[], members: by.members,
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
  return { ...scope(dashboard(d) as unknown as Parameters<typeof scope>[0], viewer), realRole: "dono" };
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
      const end = start + service.durationMin * 60_000;
      const conflict = appts.some((a) => a.professionalId === pro.id && (a.status === "agendado" || a.status === "confirmado")
        && start < Date.parse(a.startsAt) + a.durationMin * 60_000 && Date.parse(a.startsAt) < end);
      if (conflict) throw new UserError(`${pro.name} já tem um atendimento nesse horário.`);
      return db.collection("appointments").doc(uuid()).set({
        clientId: body.clientId, serviceId: service.id, professionalId: pro.id, startsAt: new Date(start).toISOString(), status: "agendado",
        priceCents: viewer.role !== "cliente" && typeof body.priceCents === "number" ? body.priceCents : null,
        referencePhoto: body.referencePhoto ? JSON.stringify(body.referencePhoto) : null, createdAt: now.toISOString(),
      });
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
      if (!serviceIds.length) throw new UserError("Escolha ao menos um serviço do plano.");
      const values = {
        name: text(body.name, 80, "nome"), description: String(body.description ?? "").slice(0, 200), priceCents: Number(body.priceCents),
        serviceIds: JSON.stringify(serviceIds), quantity: body.quantity === null ? null : Number(body.quantity), discountPct: Number(body.discountPct ?? 0),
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
      return db.collection("subscriptions").doc(uuid()).set({ clientId, planId: p.id, startedAt: iso, renewsAt: addMonth(iso), lastPaidAt: viewer.role === "cliente" ? null : iso, status: "ativo" });
    }
    case "registrar_pagamento": {
      const x = d.subscriptions.find((s) => s.id === body.subscriptionId);
      if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
      return db.collection("subscriptions").doc(x.id).update({ renewsAt: addMonth(x.renewsAt), lastPaidAt: now.toISOString() });
    }
    case "cancelar_assinatura":
      return db.collection("subscriptions").doc(String(body.subscriptionId)).update({ status: "cancelado" });
    default: throw new UserError("Ação desconhecida.");
  }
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
