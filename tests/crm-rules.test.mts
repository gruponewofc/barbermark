// Automações criadas pela barbearia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planRules, type Appointment, type Client, type Rule } from "../lib/crm/engine.ts";

const shop = { id: "s1", name: "Barbearia Teste", timezone: "America/Sao_Paulo" };
const now = new Date("2026-03-15T15:00:00Z"); // 12h em SP
const c = (over: Partial<Client> = {}): Client => ({ id: "c1", name: "Caio Silva", phone: "11999998888", birthday: null, consent: true, optedOutAt: null, ...over });
let n = 0;
const a = (startsAt: string, status: Appointment["status"] = "concluido", over: Partial<Appointment> = {}): Appointment =>
  ({ id: `a${++n}`, clientId: "c1", startsAt, status, serviceName: "Selagem", professionalName: "Lucas", serviceId: "sel", professionalId: "lu", ...over });
const rule = (over: Partial<Rule>): Rule => ({ id: "r1", name: "Teste", trigger: "apos_atendimento", offset: 1, message: "Oi, {nome}! {servico} em {data}.", enabled: true, ...over });
const run = (rules: Rule[], appointments: Appointment[], clients = [c()], extra: { sent?: Set<string>; at?: Date; subs?: { id: string; clientId: string; planName: string; renewsAt: string; status: string }[] } = {}) =>
  planRules({ shop, rules, clients, appointments, subscriptions: extra.subs, sentKeys: extra.sent ?? new Set(), now: extra.at ?? now });

test("depois do atendimento: sai no dia certo, com dados do serviço, e não repete", () => {
  const appt = a("2026-03-14T14:00:00Z");
  const out = run([rule({})], [appt]);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "automacao");
  assert.equal(out[0].body, "Oi, Caio! Selagem em 14/03.");
  assert.equal(run([rule({})], [appt], [c()], { sent: new Set([out[0].dedupeKey]) }).length, 0);
  assert.equal(run([rule({})], [a("2026-03-15T10:00:00Z")]).length, 0, "ainda não passou 1 dia");
  assert.equal(run([rule({})], [a("2026-03-10T10:00:00Z")]).length, 0, "passou da janela");
});

test("filtro por serviço e por barbeiro", () => {
  const appt = a("2026-03-14T14:00:00Z");
  assert.equal(run([rule({ serviceId: "outro" })], [appt]).length, 0);
  assert.equal(run([rule({ professionalId: "lu" })], [appt]).length, 1);
});

test("horas antes do horário marcado", () => {
  const appt = a("2026-03-16T14:00:00Z", "confirmado");
  assert.equal(run([rule({ trigger: "antes_horario", offset: 20 })], [appt]).length, 0, "faltam 23h: regra de 20h ainda não");
  assert.equal(run([rule({ trigger: "antes_horario", offset: 24 })], [appt]).length, 1);
});

test("sem vir há X dias, mas não se já tem horário marcado", () => {
  const old = a("2026-02-10T14:00:00Z");
  assert.equal(run([rule({ trigger: "sem_visita", offset: 33 })], [old]).length, 1);
  assert.equal(run([rule({ trigger: "sem_visita", offset: 33 })], [old, a("2026-03-20T14:00:00Z", "agendado")]).length, 0);
});

test("quem faltou recebe convite para remarcar", () => {
  assert.equal(run([rule({ trigger: "faltou", offset: 2 })], [a("2026-03-15T12:00:00Z", "faltou")]).length, 1);
  assert.equal(run([rule({ trigger: "faltou", offset: 4 })], [a("2026-03-15T12:00:00Z", "faltou")]).length, 0);
});

test("primeira visita e aniversário chegando", () => {
  assert.equal(run([rule({ trigger: "primeira_visita", offset: 1 })], [a("2026-03-14T13:00:00Z")]).length, 1);
  const bday = c({ birthday: "1990-03-18" });
  const out = run([rule({ trigger: "antes_aniversario", offset: 3, message: "{nome}, dia {data} é seu aniversário!" })], [], [bday]);
  assert.equal(out.length, 1);
  assert.equal(out[0].body, "Caio, dia 18/03 é seu aniversário!");
});

test("plano vencendo e regra desligada", () => {
  const subs = [{ id: "sub1", clientId: "c1", planName: "Plano Corte", renewsAt: "2026-03-17T15:00:00Z", status: "ativo" }];
  const r = rule({ trigger: "plano_vencendo", offset: 3, message: "Seu {plano} renova em {data}." });
  assert.deepEqual(run([r], [], [c()], { subs }).map((m) => m.body), ["Seu Plano Corte renova em 17/03."]);
  assert.equal(run([{ ...r, enabled: false }], [], [c()], { subs }).length, 0);
  assert.equal(run([r], [], [c({ consent: false })], { subs }).length, 0, "sem autorização não envia");
});

test("regra nova não manda mensagem sobre o que aconteceu antes de existir", () => {
  const appt = a("2026-03-14T14:00:00Z");
  assert.equal(run([rule({ createdAt: "2026-03-15T10:00:00Z" })], [appt]).length, 0);
  assert.equal(run([rule({ createdAt: "2026-03-01T10:00:00Z" })], [appt]).length, 1);
  assert.equal(run([rule({ trigger: "faltou", offset: 2, createdAt: "2026-03-15T14:00:00Z" })], [a("2026-03-15T12:00:00Z", "faltou")]).length, 0);
});
