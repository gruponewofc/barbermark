// Áreas, permissões e planos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonth, can, coverage, freeSlots, planUsage, scope, subStatus } from "../lib/crm/access.ts";

test("cada área só faz o que pode", () => {
  assert.ok(can("dono", "novo_plano"));
  assert.ok(can("recepcao", "novo_agendamento") && !can("recepcao", "novo_plano") && !can("recepcao", "salvar_config"));
  assert.ok(can("barbeiro", "status_agendamento") && !can("barbeiro", "nova_campanha"));
  assert.ok(can("cliente", "cancelar_meu_horario") && !can("cliente", "novo_cliente") && !can("cliente", "status_agendamento"));
});

test("um mês depois, respeitando o fim do mês", () => {
  assert.equal(addMonth("2026-01-31T12:00:00.000Z").slice(0, 10), "2026-02-28");
  assert.equal(addMonth("2026-03-15T12:00:00.000Z", -1).slice(0, 10), "2026-02-15");
});

test("plano: uso no ciclo, saldo, desconto fora do plano e atraso", () => {
  const now = Date.parse("2026-03-15T15:00:00Z");
  const plan = { id: "p1", name: "Corte", priceCents: 12000, serviceIds: ["corte"], quantity: 4, discountPct: 10 };
  const sub = { id: "s1", clientId: "c1", planId: "p1", renewsAt: "2026-04-01T12:00:00Z", status: "ativo", startedAt: "2026-02-01T12:00:00Z" };
  const appts = [
    { id: "a1", clientId: "c1", startsAt: "2026-03-05T12:00:00Z", status: "concluido", serviceId: "corte", subscriptionId: "s1" },
    { id: "a2", clientId: "c1", startsAt: "2026-02-20T12:00:00Z", status: "concluido", serviceId: "corte", subscriptionId: "s1" }, // ciclo anterior
  ];
  assert.equal(planUsage(sub, appts), 1);
  const cov = coverage("c1", "corte", [sub], [plan], appts, now)!;
  assert.equal(cov.remaining, 3); assert.ok(cov.covered);
  assert.equal(coverage("c1", "barba", [sub], [plan], appts, now)!.discountPct, 10);
  assert.equal(subStatus({ ...sub, renewsAt: "2026-03-10T12:00:00Z" }, now), "atrasado");
  assert.equal(coverage("c1", "corte", [{ ...sub, renewsAt: "2026-03-10T12:00:00Z" }], [plan], appts, now), null, "atrasado não usa o plano");
});

test("horários livres pulam os ocupados e o passado", () => {
  const now = Date.parse("2026-03-15T13:10:00Z"); // 10:10 em SP
  const slots = freeSlots("2026-03-15", 30, "p1", [{ professionalId: "p1", startsAt: "2026-03-15T14:00:00Z", durationMin: 60, status: "confirmado" }], now);
  assert.ok(!slots.includes("10:30"), "menos de 30 min");
  assert.ok(slots.includes("12:00") && !slots.includes("11:00") && !slots.includes("11:30") && slots.includes("10:45") === false);
});

test("o cliente não vê nome nem telefone de outros clientes", () => {
  const data = {
    shop: {}, clients: [{ id: "c1", name: "João" }, { id: "c2", name: "Pedro" }], services: [], professionals: [{ id: "p1", name: "Caio", commissionPct: 50 }],
    appointments: [{ id: "a1", clientId: "c2", startsAt: "x", status: "agendado", professionalId: "p1", durationMin: 30, serviceName: "Corte" }],
    messages: [{ id: "m1", clientId: "c2", kind: "manual" }], campaigns: [], plans: [], subscriptions: [], rules: [], members: [],
  };
  const v = scope(data, { role: "cliente", clientId: "c1" });
  assert.deepEqual(v.clients.map((c) => c.name), ["João"]);
  assert.equal(v.appointments[0].clientId, ""); assert.equal(v.appointments[0].serviceName, "");
  assert.equal(v.messages.length, 0);
  assert.equal((v.professionals[0] as { commissionPct?: number }).commissionPct, undefined);
});

test("plano montado pelo dono: cada serviço com sua quantidade", async () => {
  const { coverage, parsePlanRow, planLimit } = await import("../lib/crm/access.ts");
  const plan = parsePlanRow({ id: "pl", name: "Plano B", priceCents: 15000, quantity: null, discountPct: 0,
    serviceIds: JSON.stringify(["corte", "barba"]), limits: JSON.stringify({ corte: 4, barba: null }), perks: JSON.stringify(["Cerveja na faixa"]) });
  assert.equal(planLimit(plan, "corte"), 4);
  assert.equal(planLimit(plan, "barba"), null);
  assert.equal(planLimit(plan, "sobrancelha"), 0);
  assert.deepEqual(plan.perks, ["Cerveja na faixa"]);
  const now = Date.parse("2026-12-10T12:00:00Z");
  const sub = { id: "s", clientId: "c", planId: "pl", startedAt: "2026-11-20T00:00:00Z", renewsAt: "2026-12-20T00:00:00Z", lastPaidAt: "2026-11-20T00:00:00Z", status: "ativo" };
  const used = [1, 2, 3, 4].map((i) => ({ id: "a" + i, clientId: "c", startsAt: `2026-12-0${i}T12:00:00Z`, status: "concluido", serviceId: "corte", subscriptionId: "s" }));
  const corte = coverage("c", "corte", [sub], [plan], used, now);
  assert.equal(corte?.covered, false); // os 4 cortes já foram usados
  const barba = coverage("c", "barba", [sub], [plan], used, now);
  assert.equal(barba?.covered, true); // barba é à vontade e não divide a conta com o corte
});
