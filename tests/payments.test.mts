// Pagamentos: Asaas (cartão), balcão e renovação do plano.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkKey, createCardSubscription, openInvoiceUrl, parseAsaasWebhook, validCpf } from "../lib/payments/asaas.ts";
import { counterReminder, receiptMessage, renewAfterPayment } from "../lib/crm/billing.ts";
import { addMonth, subStatus } from "../lib/crm/access.ts";

test("CPF: aceita válido e recusa inválido", () => {
  assert.equal(validCpf("529.982.247-25"), true);
  assert.equal(validCpf("111.111.111-11"), false);
  assert.equal(validCpf("529.982.247-24"), false);
});

test("Asaas: chamadas usam access_token, ambiente certo e sem dados de cartão", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.includes("/payments")) return new Response(JSON.stringify({ data: [{ id: "pay_2", invoiceUrl: "https://asaas/i/2", status: "PENDING", dueDate: "2027-01-10", value: 150 }, { id: "pay_1", invoiceUrl: "https://asaas/i/1", status: "PENDING", dueDate: "2026-12-10", value: 150 }] }));
    return new Response(JSON.stringify({ id: "sub_1" }));
  }) as typeof fetch;
  const cfg = { apiKey: "chave", env: "sandbox" as const };
  await checkKey(cfg, fake);
  const sub = await createCardSubscription(cfg, { customer: "cus_1", valueCents: 15000, nextDueDate: "2026-12-10", description: "Plano B", ref: "s1" }, fake);
  assert.equal(sub.id, "sub_1");
  assert.equal(await openInvoiceUrl(cfg, "sub_1", fake), "https://asaas/i/1");
  assert.ok(calls.every((c) => c.url.startsWith("https://api-sandbox.asaas.com/v3/")));
  assert.equal((calls[0].init.headers as Record<string, string>).access_token, "chave");
  const body = JSON.parse(String(calls[1].init.body));
  assert.equal(body.billingType, "CREDIT_CARD");
  assert.equal(body.value, 150);
  assert.equal(body.cycle, "MONTHLY");
  assert.equal("creditCard" in body, false);
});

test("Asaas: erro de chave vira mensagem em português", async () => {
  const fake = (async () => new Response(JSON.stringify({ errors: [{ code: "invalid_access_token", description: "x" }] }), { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(checkKey({ apiKey: "x", env: "producao" }, fake), /Chave da API do Asaas inválida/);
});

test("Webhook do Asaas: pagamento confirmado e eventos ignorados", () => {
  const ev = parseAsaasWebhook({ event: "PAYMENT_CONFIRMED", payment: { id: "pay_1", subscription: "sub_1", value: 149.9, dueDate: "2026-12-10", confirmedDate: "2026-12-10", billingType: "CREDIT_CARD" } });
  assert.equal(ev?.kind, "pago");
  assert.equal(ev?.valueCents, 14990);
  assert.equal(ev?.subscriptionId, "sub_1");
  assert.equal(parseAsaasWebhook({ event: "PAYMENT_CREATED", payment: { id: "p" } }), null);
  assert.equal(parseAsaasWebhook({ nada: 1 }), null);
});

test("Renovação: 1º pagamento cobre o mês atual, os seguintes empurram um mês", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  assert.equal(renewAfterPayment({ renewsAt: "2027-01-03T12:00:00.000Z", lastPaidAt: null }, now, addMonth), "2027-01-03T12:00:00.000Z");
  assert.equal(renewAfterPayment({ renewsAt: "2027-01-03T12:00:00.000Z", lastPaidAt: "2026-12-03T12:00:00Z" }, now, addMonth).slice(0, 10), "2027-02-03");
});

test("Assinatura no cartão só vale depois do 1º pagamento", () => {
  const base = { id: "s", clientId: "c", planId: "p", startedAt: "2026-12-03T00:00:00Z", renewsAt: "2027-01-03T00:00:00Z", status: "ativo" };
  const now = Date.parse("2026-12-04T00:00:00Z");
  assert.equal(subStatus({ ...base, payMode: "cartao", lastPaidAt: null }, now), "aguardando");
  assert.equal(subStatus({ ...base, payMode: "cartao", lastPaidAt: "2026-12-03T00:00:00Z" }, now), "ativo");
  assert.equal(subStatus({ ...base, payMode: "balcao", lastPaidAt: null }, now), "ativo");
});

test("Mensagens de balcão e recibo", () => {
  assert.match(counterReminder("João", "Plano B", 15000, "2026-12-10T00:00:00Z", "Barbearia X"), /pagar no balcão da Barbearia X/);
  assert.match(receiptMessage("João", "Plano B", 15000, "pix_balcao", "2027-01-10T00:00:00Z"), /pix no balcão.*10\/01\/2027/);
});
