// Testes do motor do CRM. Rodar com: pnpm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TEMPLATES, isBirthdayToday, planAutomations, planCampaign, typicalIntervalDays,
  type Appointment, type Client, type Settings,
} from "../lib/crm/engine.ts";

const shop = { id: "s1", name: "Barbearia Teste", timezone: "America/Sao_Paulo" };
const settings: Settings = {
  reminderEnabled: true, reminderMinutes: 30, reminderTemplate: DEFAULT_TEMPLATES.reminder,
  returnEnabled: true, returnGraceDays: 2, returnMinVisits: 2, returnTemplate: DEFAULT_TEMPLATES.return,
  birthdayEnabled: true, birthdayDiscount: "15%", birthdayTemplate: DEFAULT_TEMPLATES.birthday,
};
const client = (over: Partial<Client> = {}): Client =>
  ({ id: "c1", name: "Caio Silva", phone: "11999998888", birthday: null, consent: true, optedOutAt: null, ...over });
let seq = 0;
const appt = (startsAt: string, status: Appointment["status"] = "concluido", clientId = "c1"): Appointment =>
  ({ id: `a${++seq}`, clientId, startsAt, status, serviceName: "Corte", professionalName: "Lucas" });
// 15/03/2026 12:00 em São Paulo (UTC-3)
const now = new Date("2026-03-15T15:00:00Z");
const plan = (clients: Client[], appointments: Appointment[], extra: Partial<Settings> = {}, sent = new Set<string>(), at = now) =>
  planAutomations({ shop, settings: { ...settings, ...extra }, clients, appointments, sentKeys: sent, now: at });

test("lembrete sai 30 minutos antes, com horário local e nome", () => {
  const a = appt("2026-03-15T15:25:00Z", "agendado");
  const out = plan([client()], [a]);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "lembrete");
  assert.equal(out[0].dedupeKey, `lembrete:${a.id}`);
  assert.match(out[0].body, /Oi, Caio!.*às 12:25 \(Corte com Lucas\)/);
});

test("lembrete não sai cedo demais, depois do horário, nem para confirmado ou cancelado", () => {
  assert.equal(plan([client()], [appt("2026-03-15T15:31:00Z", "agendado")]).length, 0);
  assert.equal(plan([client()], [appt("2026-03-15T14:59:00Z", "agendado")]).length, 0);
  assert.equal(plan([client()], [appt("2026-03-15T15:20:00Z", "confirmado")]).length, 0);
  assert.equal(plan([client()], [appt("2026-03-15T15:20:00Z", "cancelado")]).length, 0);
});

test("nenhuma mensagem para quem não autorizou ou pediu para sair", () => {
  const a = appt("2026-03-15T15:20:00Z", "agendado");
  assert.equal(plan([client({ consent: false })], [a]).length, 0);
  assert.equal(plan([client({ optedOutAt: "2026-01-01T00:00:00Z" })], [a]).length, 0);
});

test("mensagem já enviada não sai de novo", () => {
  const a = appt("2026-03-15T15:20:00Z", "agendado");
  assert.equal(plan([client()], [a], {}, new Set([`lembrete:${a.id}`])).length, 0);
});

test("intervalo habitual é a mediana entre visitas", () => {
  assert.equal(typicalIntervalDays([appt("2026-01-01T12:00:00Z"), appt("2026-01-15T12:00:00Z"), appt("2026-01-29T12:00:00Z")], 2), 14);
  assert.equal(typicalIntervalDays([appt("2026-01-01T12:00:00Z")], 2), null);
});

test("convite de retorno: volta a cada 14 dias, sai no 16º dia sem reserva", () => {
  const visits = [appt("2026-02-13T15:00:00Z"), appt("2026-02-27T15:00:00Z")];
  // dia 15: ainda não
  assert.equal(plan([client()], visits, {}, new Set(), new Date("2026-03-14T15:00:00Z")).length, 0);
  // dia 16: sai
  const out = plan([client()], visits, {}, new Set(), new Date("2026-03-15T15:00:00Z"));
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "retorno");
  assert.equal(out[0].dedupeKey, `retorno:c1:${visits[1].id}`);
});

test("convite de retorno não sai se já tem horário marcado, se tem poucas visitas ou se passou da janela", () => {
  const visits = [appt("2026-02-13T15:00:00Z"), appt("2026-02-27T15:00:00Z")];
  assert.equal(plan([client()], [...visits, appt("2026-03-20T15:00:00Z", "agendado")]).length, 0);
  assert.equal(plan([client()], [appt("2026-02-27T15:00:00Z")]).length, 0);
  assert.equal(plan([client()], visits, {}, new Set(), new Date("2026-04-15T15:00:00Z")).length, 0);
});

test("aniversário: sai a partir das 9h locais, uma vez por ano", () => {
  const c = client({ birthday: "1990-03-15" });
  assert.equal(plan([c], [], {}, new Set(), new Date("2026-03-15T11:00:00Z")).length, 0); // 8h local
  const out = plan([c], []);
  assert.equal(out.length, 1);
  assert.equal(out[0].dedupeKey, "aniversario:c1:2026");
  assert.match(out[0].body, /15% de desconto/);
  assert.equal(plan([c], [], {}, new Set(["aniversario:c1:2026"])).length, 0);
});

test("aniversário respeita o fuso: 23h de 14/03 em SP ainda não é dia 15", () => {
  assert.equal(isBirthdayToday("1990-03-15", new Date("2026-03-15T02:00:00Z"), shop.timezone), false);
  assert.equal(isBirthdayToday("1990-03-15", new Date("2026-03-15T03:30:00Z"), shop.timezone), true);
});

test("29 de fevereiro conta em 28/02 nos anos não bissextos", () => {
  assert.equal(isBirthdayToday("2000-02-29", new Date("2027-02-28T15:00:00Z"), shop.timezone), true);
  assert.equal(isBirthdayToday("2000-02-29", new Date("2028-02-28T15:00:00Z"), shop.timezone), false);
});

test("automação desligada não envia", () => {
  const out = plan([client({ birthday: "1990-03-15" })], [appt("2026-03-15T15:20:00Z", "agendado")],
    { reminderEnabled: false, birthdayEnabled: false });
  assert.equal(out.length, 0);
});

test("campanha: segmento de inativos, só quem autorizou e sem repetir", () => {
  const clients = [client({ id: "c1" }), client({ id: "c2", name: "Rafa" }), client({ id: "c3", consent: false })];
  const appointments = [
    appt("2026-01-10T15:00:00Z", "concluido", "c1"), // inativo
    appt("2026-03-10T15:00:00Z", "concluido", "c2"), // ativo
    appt("2026-01-10T15:00:00Z", "concluido", "c3"), // inativo sem autorização
  ];
  const campaign = { id: "k1", message: "Oi, {nome}! Promoção na {barbearia}.", segment: "inativos" as const };
  const out = planCampaign(campaign, { shop, clients, appointments, sentKeys: new Set(), now });
  assert.deepEqual(out.map((m) => m.clientId), ["c1"]);
  assert.equal(out[0].body, "Oi, Caio! Promoção na Barbearia Teste.");
  assert.equal(planCampaign(campaign, { shop, clients, appointments, sentKeys: new Set(["campanha:k1:c1"]), now }).length, 0);
});

test("serviços em sequência viram um lembrete só, citando todos", async () => {
  const { planAutomations, DEFAULT_TEMPLATES } = await import("../lib/crm/engine.ts");
  const now = new Date("2026-12-03T12:00:00Z");
  const base = { clientId: "c1", status: "agendado" as const, professionalName: "Caio", professionalId: "p1" };
  const appointments = [
    { ...base, id: "a1", startsAt: "2026-12-03T12:30:00Z", serviceName: "Sobrancelha", durationMin: 15 },
    { ...base, id: "a2", startsAt: "2026-12-03T12:45:00Z", serviceName: "Risquinho", durationMin: 10 },
  ];
  const out = planAutomations({
    shop: { id: "s", name: "Barbearia", timezone: "America/Sao_Paulo" },
    settings: { reminderEnabled: true, reminderMinutes: 60, reminderTemplate: DEFAULT_TEMPLATES.reminder, returnEnabled: false, birthdayEnabled: false } as never,
    clients: [{ id: "c1", name: "João Silva", phone: "11999990000", consent: true } as never],
    appointments, sentKeys: new Set(), now,
  });
  const reminders = out.filter((m) => m.kind === "lembrete");
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].appointmentId, "a1");
  assert.match(reminders[0].body, /Sobrancelha \+ Risquinho/);
});
