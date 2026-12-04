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

export type PayMethod = "pix_balcao" | "dinheiro" | "cartao_maquininha" | "cartao_online";
export const PAY_METHOD_LABEL: Record<PayMethod, string> = {
  pix_balcao: "Pix no balcão", dinheiro: "Dinheiro", cartao_maquininha: "Cartão na maquininha", cartao_online: "Cartão de crédito (automático)",
};
/** Para o caixa: em qual forma de pagamento o dinheiro entrou. */
export const METHOD_TO_CASH: Record<PayMethod, "pix" | "dinheiro" | "credito"> = { pix_balcao: "pix", dinheiro: "dinheiro", cartao_maquininha: "credito", cartao_online: "credito" };

/**
 * Pagamento do plano recebido: até quando ele passa a valer.
 * O 1º pagamento cobre o mês que começou na assinatura; os seguintes empurram um mês.
 */
export function renewAfterPayment(sub: { renewsAt: string; lastPaidAt: string | null }, now: number, addMonth: (iso: string) => string) {
  if (!sub.lastPaidAt && Date.parse(sub.renewsAt) > now) return sub.renewsAt;
  return addMonth(sub.renewsAt);
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Recibo que vai pelo WhatsApp quando o pagamento do plano entra. */
export function receiptMessage(firstName: string, planName: string, cents: number, method: PayMethod, until: string) {
  return `Oi, ${firstName}! Recebemos ${brl(cents)} do ${planName} (${PAY_METHOD_LABEL[method].toLowerCase()}). Seu plano está em dia até ${br(until)}. Valeu! ✂️`;
}

/** Lembrete do plano para quem paga no balcão (sem Pix de gateway). */
export function counterReminder(firstName: string, planName: string, cents: number, dueAt: string, shopName: string) {
  return `Oi, ${firstName}! A mensalidade do ${planName} (${brl(cents)}) vence em ${br(dueAt)}. É só pagar no balcão da ${shopName} na sua próxima visita: Pix, dinheiro ou cartão.`;
}

/** Mensagem com o link seguro do Asaas para o cliente cadastrar o cartão. */
export function cardLinkMessage(firstName: string, planName: string, cents: number, url: string) {
  return `Oi, ${firstName}! Para ativar o ${planName} (${brl(cents)}/mês no cartão), cadastre seu cartão neste link seguro:\n${url}\nDepois disso a cobrança é automática todo mês.`;
}
