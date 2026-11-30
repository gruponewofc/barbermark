// Painel do CRM Barbermark em versão de teste, publicado como página do Claude.
// É o mesmo painel (app/painel/page.tsx) e o mesmo motor de regras
// (lib/crm/engine.ts) do sistema. A diferença: em vez do servidor
// (/api/painel), as ações rodam aqui no navegador e os dados ficam no
// banco desta página.
import { createRoot } from "react-dom/client";
import Painel from "/home/user/barbermark/app/painel/page";
import {
  DEFAULT_TEMPLATES, planAutomations, planCampaign, returnInfo,
  type Appointment, type Client, type PlannedMessage, type Segment, type Settings, type Shop,
} from "/home/user/barbermark/lib/crm/engine";

type Snap = { id: string; exists: boolean; data(): Record<string, unknown> | undefined };
type DocRef = { get(): Promise<Snap>; set(d: Record<string, unknown>): Promise<void>; update(d: Record<string, unknown>): Promise<void> };
type Db = { doc(p: string): DocRef; collection(p: string): { doc(id?: string): DocRef; get(): Promise<{ docs: Snap[] }> } };
type ClaudeRuntime = { use(name: string): Promise<unknown> };
const runtime = (window as unknown as { claude?: ClaudeRuntime }).claude;
const dbPromise = (runtime?.use("db") ?? Promise.resolve(null)) as Promise<Db | null>;
const userPromise = (runtime?.use("user") ?? Promise.resolve(null)) as Promise<{ isOwner(): Promise<boolean> } | null>;

class UserError extends Error {}
const uuid = () => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Row = Record<string, unknown> & { id: string };
async function all(db: Db, name: string): Promise<Row[]> {
  const snap = await db.collection(name).get();
  return snap.docs.filter((d) => d.exists).map((d) => ({ ...(d.data() ?? {}), id: d.id }));
}

type Data = {
  shop: Shop; settings: Settings; clients: (Client & { createdAt: string })[];
  services: { id: string; name: string; durationMin: number; priceCents: number }[];
  professionals: { id: string; name: string }[];
  rawAppointments: Row[]; messages: Row[]; campaigns: Row[];
};

async function loadAll(db: Db): Promise<Data | null> {
  const [shopSnap, settingsSnap] = await Promise.all([db.doc("crm/shop").get(), db.doc("crm/settings").get()]);
  if (!shopSnap.exists) return null;
  const [clients, services, professionals, rawAppointments, messages, campaigns] = await Promise.all(
    ["clients", "services", "professionals", "appointments", "messages", "campaigns"].map((n) => all(db, n)));
  return {
    shop: shopSnap.data() as Shop, settings: settingsSnap.data() as Settings,
    clients: clients as unknown as Data["clients"], services: services as unknown as Data["services"],
    professionals: professionals as unknown as Data["professionals"], rawAppointments, messages, campaigns,
  };
}

/** Agendamentos com nome do serviço e do profissional, no formato do motor. */
function joined(d: Data) {
  const svc = new Map(d.services.map((s) => [s.id, s]));
  const pro = new Map(d.professionals.map((p) => [p.id, p]));
  return d.rawAppointments.flatMap((a) => {
    const s = svc.get(String(a.serviceId)); const p = pro.get(String(a.professionalId));
    if (!s || !p) return [];
    return [{ id: a.id, clientId: String(a.clientId), startsAt: String(a.startsAt), status: a.status as Appointment["status"],
      serviceId: s.id, professionalId: p.id, serviceName: s.name, durationMin: s.durationMin, priceCents: s.priceCents, professionalName: p.name }];
  }).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Grava mensagens planejadas. O id do documento é a chave anti-repetição: a mesma mensagem nunca sai duas vezes. */
async function deliver(db: Db, d: Data, planned: PlannedMessage[], now: Date) {
  const have = new Set(d.messages.map((m) => m.id));
  let sent = 0;
  for (const m of planned) {
    const id = m.dedupeKey;
    if (have.has(id)) continue;
    await db.collection("messages").doc(id).set({
      clientId: m.clientId, kind: m.kind, dedupeKey: m.dedupeKey, appointmentId: m.appointmentId ?? null,
      campaignId: m.campaignId ?? null, body: m.body, channel: "simulado", status: "enviada", sentAt: now.toISOString(), reply: null, repliedAt: null,
    });
    have.add(id); sent++;
  }
  return sent;
}

async function runAutomations(db: Db, d: Data, now = new Date()) {
  const planned = planAutomations({
    shop: d.shop, settings: d.settings, clients: d.clients, appointments: joined(d),
    sentKeys: new Set(d.messages.map((m) => m.id)), now,
  });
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
    messages: [...d.messages].sort(byDesc("sentAt")).slice(0, 200),
    campaigns: [...d.campaigns].sort(byDesc("createdAt")).slice(0, 50),
  };
}

async function state(db: Db) {
  let d = await loadAll(db);
  if (!d) return { shop: null };
  if (await runAutomations(db, d)) d = (await loadAll(db))!;
  return dashboard(d);
}

async function seedDemo(db: Db, d: Data, now = new Date()) {
  if (d.clients.length) throw new UserError("Os dados de exemplo só podem ser criados numa barbearia sem clientes.");
  const day = 86_400_000;
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const created = now.toISOString();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: d.shop.timezone, month: "2-digit", day: "2-digit" }).format(now);
  const s = { corte: uuid(), barba: uuid(), combo: uuid(), sobr: uuid() };
  const p = { caio: uuid(), lucas: uuid() };
  const c = { joao: uuid(), pedro: uuid(), marcos: uuid(), rafael: uuid(), bruno: uuid() };
  const writes: [string, string, Record<string, unknown>][] = [
    ["services", s.corte, { name: "Corte", durationMin: 30, priceCents: 5000 }],
    ["services", s.barba, { name: "Barba", durationMin: 30, priceCents: 4000 }],
    ["services", s.combo, { name: "Corte + barba", durationMin: 45, priceCents: 9000 }],
    ["services", s.sobr, { name: "Sobrancelha", durationMin: 15, priceCents: 2000 }],
    ["professionals", p.caio, { name: "Caio" }],
    ["professionals", p.lucas, { name: "Lucas" }],
    ["clients", c.joao, { name: "João Pereira", phone: "11988887777", birthday: "1992-07-10", consent: true, optedOutAt: null, createdAt: created }],
    ["clients", c.pedro, { name: "Pedro Almeida", phone: "11977776666", birthday: "1988-01-22", consent: true, optedOutAt: null, createdAt: created }],
    ["clients", c.marcos, { name: "Marcos Souza", phone: "11966665555", birthday: `1995-${today}`, consent: true, optedOutAt: null, createdAt: created }],
    ["clients", c.rafael, { name: "Rafael Costa", phone: "11955554444", birthday: null, consent: true, optedOutAt: null, createdAt: created }],
    ["clients", c.bruno, { name: "Bruno Lima", phone: "11944443333", birthday: `1990-${today}`, consent: false, optedOutAt: null, createdAt: created }],
  ];
  const appt = (clientId: string, serviceId: string, professionalId: string, startsAt: string, status: string): [string, string, Record<string, unknown>] =>
    ["appointments", uuid(), { clientId, serviceId, professionalId, startsAt, status, createdAt: created }];
  writes.push(
    appt(c.joao, s.corte, p.caio, at(-40 * day), "concluido"),
    appt(c.joao, s.corte, p.caio, at(20 * 60_000), "agendado"),
    appt(c.pedro, s.combo, p.lucas, at(-44 * day), "concluido"),
    appt(c.pedro, s.combo, p.lucas, at(-30 * day), "concluido"),
    appt(c.pedro, s.combo, p.lucas, at(-16 * day), "concluido"),
    appt(c.marcos, s.barba, p.lucas, at(-10 * day), "concluido"),
    appt(c.rafael, s.corte, p.caio, at(-60 * day), "concluido"),
    appt(c.bruno, s.corte, p.caio, at(-5 * day), "concluido"),
    appt(c.bruno, s.barba, p.lucas, at(2 * day), "agendado"),
  );
  await Promise.all(writes.map(([col, id, data]) => db.collection(col).doc(id).set(data)));
}

const text = (v: unknown, max: number, label: string) => {
  const s = String(v ?? "").trim();
  if (!s || s.length > max) throw new UserError(`Confira o campo ${label}.`);
  return s;
};

async function handle(db: Db, body: Record<string, unknown>) {
  const now = new Date();
  if (body.action === "criar_barbearia") {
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
  switch (body.action) {
    case "dados_exemplo": return seedDemo(db, d, now);
    case "rodar_crm": return;
    case "salvar_config": {
      const { action: _a, ...values } = body;
      return db.doc("crm/settings").update(values);
    }
    case "novo_cliente": {
      const phone = String(body.phone ?? "").replace(/\D/g, "");
      if (!/^\d{10,13}$/.test(phone)) throw new UserError("Confira o WhatsApp com DDD.");
      return db.collection("clients").doc(uuid()).set({
        name: text(body.name, 120, "nome"), phone, birthday: body.birthday || null,
        consent: body.consent === true, optedOutAt: null, createdAt: now.toISOString(),
      });
    }
    case "autorizacao_cliente":
      return db.collection("clients").doc(String(body.clientId)).update(body.consent ? { consent: true, optedOutAt: null } : { consent: false });
    case "novo_servico":
      return db.collection("services").doc(uuid()).set({ name: text(body.name, 80, "nome"), durationMin: Number(body.durationMin), priceCents: Number(body.priceCents) });
    case "novo_profissional":
      return db.collection("professionals").doc(uuid()).set({ name: text(body.name, 80, "nome") });
    case "novo_agendamento": {
      const service = d.services.find((s) => s.id === body.serviceId);
      const pro = d.professionals.find((p) => p.id === body.professionalId);
      if (!service || !pro || !d.clients.some((c) => c.id === body.clientId)) throw new UserError("Cliente, serviço ou profissional não encontrado.");
      const start = Date.parse(String(body.startsAt));
      if (Number.isNaN(start)) throw new UserError("Confira a data e a hora.");
      const end = start + service.durationMin * 60_000;
      const conflict = joined(d).some((a) => a.professionalId === pro.id && (a.status === "agendado" || a.status === "confirmado")
        && start < Date.parse(a.startsAt) + a.durationMin * 60_000 && Date.parse(a.startsAt) < end);
      if (conflict) throw new UserError(`${pro.name} já tem um atendimento nesse horário.`);
      return db.collection("appointments").doc(uuid()).set({
        clientId: body.clientId, serviceId: service.id, professionalId: pro.id, startsAt: new Date(start).toISOString(), status: "agendado", createdAt: now.toISOString(),
      });
    }
    case "status_agendamento":
      return db.collection("appointments").doc(String(body.appointmentId)).update({ status: body.status });
    case "nova_campanha": {
      const id = uuid();
      const campaign = { name: text(body.name, 80, "nome"), message: text(body.message, 600, "mensagem"), segment: body.segment as Segment };
      await db.collection("campaigns").doc(id).set({ ...campaign, createdAt: now.toISOString(), sentAt: null, recipients: 0 });
      const planned = planCampaign({ id, ...campaign }, { shop: d.shop, clients: d.clients, appointments: joined(d), sentKeys: new Set(d.messages.map((m) => m.id)), now });
      const sent = await deliver(db, d, planned, now);
      return db.collection("campaigns").doc(id).update({ sentAt: now.toISOString(), recipients: sent });
    }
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
    default: throw new UserError("Ação desconhecida.");
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("/api/painel")) return realFetch(input, init);
  const db = await dbPromise;
  const user = await userPromise;
  if (!db) return json({ error: "Abra este link logado na sua conta do Claude para usar o painel." }, 503);
  try {
    if ((init?.method ?? "GET").toUpperCase() === "POST") {
      if (!((await user?.isOwner().catch(() => false)) ?? false)) return json({ error: "Só o dono deste link de teste pode fazer alterações." }, 403);
      await handle(db, JSON.parse(String(init?.body ?? "{}")));
    }
    return json(await state(db));
  } catch (error) {
    if (error instanceof UserError) return json({ error: error.message }, 400);
    console.error(error);
    return json({ error: "Algo deu errado. Tente novamente." }, 500);
  }
};

createRoot(document.getElementById("root")!).render(<Painel />);
