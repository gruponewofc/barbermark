// Cobrança automática dos planos. Funções puras: decidem QUANDO cobrar.
// Quem cria a cobrança no gateway (Asaas, Mercado Pago…) é lib/payments.

const DAY = 86_400_000;

export type ChargeLike = { id: string; subscriptionId: string | null; dueAt: string; status: string };
export type PlannedCharge = { subscriptionId: string; clientId: string; amountCents: number; description: string; dueAt: string };

/**
 * Cobranças de plano que precisam ser geradas agora: X dias antes da renovação
 * (ou já vencidas), uma por ciclo de cada assinatura.
 */
export function planCharges(
  subs: { id: string; clientId: string; planId: string; renewsAt: string; status: string }[],
  plans: { id: string; name: string; priceCents: number }[],
  charges: ChargeLike[], now: number, daysBefore: number,
): PlannedCharge[] {
  const out: PlannedCharge[] = [];
  for (const sub of subs) {
    if (sub.status === "cancelado") continue;
    const plan = plans.find((p) => p.id === sub.planId);
    if (!plan || plan.priceCents <= 0) continue;
    if (Date.parse(sub.renewsAt) - daysBefore * DAY > now) continue;
    const cycle = sub.renewsAt.slice(0, 10);
    if (charges.some((c) => c.subscriptionId === sub.id && c.dueAt.slice(0, 10) === cycle && c.status !== "cancelado")) continue;
    out.push({ subscriptionId: sub.id, clientId: sub.clientId, amountCents: plan.priceCents, description: `${plan.name} · vence ${cycle.split("-").reverse().join("/")}`, dueAt: sub.renewsAt });
  }
  return out;
}

/** Situação da cobrança agora: paga, pendente ou vencida. */
export function chargeStatus(c: { status: string; dueAt: string }, now: number) {
  if (c.status === "pago" || c.status === "cancelado") return c.status;
  return Date.parse(c.dueAt) < now ? "vencido" : "pendente";
}

/** Código Pix "copia e cola" de mentira, só para o modo simulado. */
export function fakePixCode(id: string, amountCents: number) {
  const amount = (amountCents / 100).toFixed(2);
  return `00020126580014BR.GOV.BCB.PIX0136barbermark-teste-${id.slice(0, 8)}5204000053039865406${amount}5802BR5913BARBERMARK6009SAOPAULO62070503***6304TEST`;
}
