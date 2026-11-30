// Os dados de exemplo precisam fazer sentido para o motor do CRM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDemo } from "../lib/crm/demo.ts";
import { DEFAULT_TEMPLATES, planAutomations, type Settings } from "../lib/crm/engine.ts";

const settings: Settings = {
  reminderEnabled: true, reminderMinutes: 30, reminderTemplate: DEFAULT_TEMPLATES.reminder,
  returnEnabled: true, returnGraceDays: 2, returnMinVisits: 2, returnTemplate: DEFAULT_TEMPLATES.return,
  birthdayEnabled: true, birthdayDiscount: "10%", birthdayTemplate: DEFAULT_TEMPLATES.birthday,
};
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

for (const [label, iso] of [["de manhã", "2026-03-15T12:00:00Z"], ["à noite", "2026-03-15T01:30:00Z"], ["de tarde", "2026-03-15T18:10:00Z"]]) {
  test(`exemplo gerado ${label}: sem conflitos e com as mensagens esperadas`, () => {
    const now = new Date(iso);
    const d = buildDemo(now, uuid, "Barbearia Teste");
    const dur = new Map(d.services.map((s) => [s.id, s.durationMin]));
    const active = d.appointments.filter((a) => a.status === "agendado" || a.status === "confirmado");
    for (const a of active) for (const b of active) {
      if (a === b || a.professionalId !== b.professionalId) continue;
      const as = Date.parse(a.startsAt), bs = Date.parse(b.startsAt);
      assert.ok(!(as < bs + dur.get(b.serviceId)! * 60_000 && bs < as + dur.get(a.serviceId)! * 60_000), "conflito na agenda");
    }
    for (const a of active) for (const bl of d.blocks) {
      if (a.professionalId !== bl.professionalId) continue;
      const as = Date.parse(a.startsAt);
      assert.ok(!(as < Date.parse(bl.endsAt) && Date.parse(bl.startsAt) < as + dur.get(a.serviceId)! * 60_000), "horário marcado em cima de bloqueio");
    }
    const svc = new Map(d.services.map((s) => [s.id, s.name]));
    const pro = new Map(d.professionals.map((p) => [p.id, p.name]));
    const appts = d.appointments.map((a) => ({ ...a, serviceName: svc.get(a.serviceId)!, professionalName: pro.get(a.professionalId)! }));
    const clients = d.clients.map((c) => ({ ...c, optedOutAt: null }));
    const out = planAutomations({ shop: { id: "s", name: "Barbearia Teste", timezone: "America/Sao_Paulo" }, settings, clients, appointments: appts, sentKeys: new Set(d.messages.map((m) => m.dedupeKey)), now });
    const who = (k: string) => out.filter((m) => m.kind === k).map((m) => d.clients.find((c) => c.id === m.clientId)!.name.split(" ")[0]);
    assert.ok(who("lembrete").includes("João"));
    assert.deepEqual(who("retorno"), ["Pedro"]);
    assert.ok(!who("aniversario").includes("Bruno"));
  });
}
