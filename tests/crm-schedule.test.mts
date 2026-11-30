// Expediente, folgas, bloqueios, lista de espera e cobrança automática.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_HOURS, dayOffRange, openSlots, slotProblem, waitlistMatches, type Block } from "../lib/crm/schedule.ts";
import { chargeStatus, planCharges } from "../lib/crm/billing.ts";

// 2026-03-16 é segunda-feira; 2026-03-15, domingo.
const now = Date.parse("2026-03-16T11:00:00Z"); // 08:00 em SP
const block = (over: Partial<Block>): Block => ({ id: "b1", professionalId: "p1", startsAt: "2026-03-16T15:00:00Z", endsAt: "2026-03-16T16:00:00Z", reason: "Almoço", kind: "bloqueio", ...over });

test("expediente e domingo de folga", () => {
  const slots = openSlots("2026-03-16", 30, "p1", DEFAULT_HOURS, [], [], now);
  assert.equal(slots[0], "09:00"); assert.equal(slots.at(-1), "18:30");
  assert.equal(openSlots("2026-03-15", 30, "p1", DEFAULT_HOURS, [], [], now - 86_400_000).length, 0);
  assert.equal(slotProblem("p1", Date.parse("2026-03-16T22:00:00Z"), 30, DEFAULT_HOURS, [], []), "Fora do expediente (09:00 às 19:00).");
  assert.equal(slotProblem("p1", Date.parse("2026-03-15T15:00:00Z"), 30, DEFAULT_HOURS, [], []), "Esse dia é folga desse barbeiro.");
});

test("bloqueio de almoço tira os horários e avisa o motivo", () => {
  const slots = openSlots("2026-03-16", 30, "p1", DEFAULT_HOURS, [block({})], [], now);
  assert.ok(!slots.includes("12:00") && !slots.includes("12:30") && slots.includes("13:00") && !slots.includes("11:45"));
  assert.equal(slotProblem("p1", Date.parse("2026-03-16T15:30:00Z"), 30, DEFAULT_HOURS, [block({})], []), "Horário bloqueado: Almoço.");
  assert.equal(slotProblem("p2", Date.parse("2026-03-16T15:30:00Z"), 30, DEFAULT_HOURS, [block({})], []), null, "bloqueio é só do p1");
});

test("folga de vários dias (férias) fecha a agenda", () => {
  const off = { ...block({ kind: "folga", reason: "Férias" }), ...dayOffRange("2026-03-16", "2026-03-20") };
  assert.equal(openSlots("2026-03-18", 30, "p1", DEFAULT_HOURS, [off], [], now).length, 0);
  assert.ok(openSlots("2026-03-21", 30, "p1", DEFAULT_HOURS, [off], [], now).length > 0);
});

test("lista de espera acha a vaga que abre na faixa pedida", () => {
  const entry = { id: "w1", clientId: "c1", serviceId: "s1", professionalId: "p1", day: "2026-03-16", from: "10:00", to: "11:00", status: "ativo" };
  const services = [{ id: "s1", durationMin: 30 }];
  const pros = [{ id: "p1" }, { id: "p2" }];
  const busy = [
    { id: "a1", professionalId: "p1", startsAt: "2026-03-16T13:00:00Z", durationMin: 30, status: "confirmado" },
    { id: "a2", professionalId: "p1", startsAt: "2026-03-16T13:30:00Z", durationMin: 30, status: "confirmado" },
  ];
  assert.equal(waitlistMatches([entry], services, pros, [], busy, now).length, 0, "10h e 10h30 ocupados");
  const opened = [{ ...busy[0], status: "cancelado" }, busy[1]];
  const m = waitlistMatches([entry], services, pros, [], opened, now);
  assert.equal(m.length, 1); assert.equal(m[0].time, "10:00");
  assert.equal(waitlistMatches([{ ...entry, professionalId: null }], services, pros, [], busy, now)[0].professionalId, "p2", "qualquer barbeiro");
});

test("cobrança do plano: gera X dias antes, uma por ciclo, e fica vencida depois", () => {
  const subs = [{ id: "s1", clientId: "c1", planId: "pl", renewsAt: "2026-03-18T12:00:00Z", status: "ativo" }];
  const plans = [{ id: "pl", name: "Plano Corte", priceCents: 11990 }];
  assert.equal(planCharges(subs, plans, [], now, 1).length, 0, "faltam 2 dias e a regra é 1");
  const out = planCharges(subs, plans, [], now, 3);
  assert.equal(out.length, 1); assert.equal(out[0].amountCents, 11990); assert.match(out[0].description, /Plano Corte · vence 18\/03\/2026/);
  assert.equal(planCharges(subs, plans, [{ id: "c", subscriptionId: "s1", dueAt: "2026-03-18T12:00:00Z", status: "pendente" }], now, 3).length, 0);
  assert.equal(chargeStatus({ status: "pendente", dueAt: "2026-03-10T12:00:00Z" }, now), "vencido");
  assert.equal(chargeStatus({ status: "pago", dueAt: "2026-03-10T12:00:00Z" }, now), "pago");
});
