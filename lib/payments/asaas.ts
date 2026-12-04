// Asaas: gateway que recebe cartão de crédito com cobrança recorrente.
// Cada barbearia conecta a PRÓPRIA conta do Asaas (o dinheiro cai direto nela).
// O cliente digita o cartão na página segura do Asaas (invoiceUrl): o Barbermark
// nunca vê nem guarda número de cartão.
// Docs: https://docs.asaas.com (autenticação no cabeçalho access_token).

export type AsaasEnv = "producao" | "sandbox";
export type AsaasConfig = { apiKey: string; env: AsaasEnv };

export class AsaasError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AsaasError";
    this.status = status;
  }
}

export const asaasBase = (env: AsaasEnv) => env === "sandbox" ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3";

async function call<T>(cfg: AsaasConfig, method: string, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`${asaasBase(cfg.env)}${path}`, {
      method,
      headers: { "Content-Type": "application/json", access_token: cfg.apiKey, "User-Agent": "Barbermark" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AsaasError("Não foi possível falar com o Asaas agora. Tente de novo em instantes.", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* texto */ }
  if (!res.ok) {
    const errors = (data as { errors?: { code?: string; description?: string }[] } | null)?.errors;
    const first = errors?.[0];
    let msg = first?.description ?? `HTTP ${res.status}`;
    if (res.status === 401) msg = "Chave da API do Asaas inválida (confira se é de produção ou de teste).";
    if (first?.code === "invalid_environment") msg = "Essa chave é de outro ambiente: troque entre Produção e Teste (sandbox).";
    if (first?.code === "invalid_billingType") msg = "A conta do Asaas ainda não pode receber cartão: complete e aprove os dados comerciais no Asaas.";
    throw new AsaasError(msg, res.status);
  }
  return data as T;
}

/** Confere se a chave funciona (lista 1 cliente). */
export async function checkKey(cfg: AsaasConfig, fetcher?: typeof fetch) {
  await call(cfg, "GET", "/customers?limit=1", undefined, fetcher);
}

/** Cadastra o webhook que avisa o Barbermark quando um pagamento é confirmado. */
export async function createWebhook(cfg: AsaasConfig, url: string, authToken: string, email: string, fetcher?: typeof fetch) {
  return call<{ id: string }>(cfg, "POST", "/webhooks", {
    name: "Barbermark", url, email, enabled: true, interrupted: false, apiVersion: 3, authToken, sendType: "SEQUENTIALLY",
    events: ["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE", "PAYMENT_REFUNDED", "PAYMENT_DELETED"],
  }, fetcher);
}

export const onlyDigits = (s: string) => s.replace(/\D/g, "");

/** CPF válido (dígitos verificadores). */
export function validCpf(raw: string) {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

export async function createCustomer(cfg: AsaasConfig, c: { name: string; cpf: string; phone: string; email?: string | null; ref: string }, fetcher?: typeof fetch) {
  const phone = onlyDigits(c.phone).replace(/^55(?=\d{10,11}$)/, "");
  return call<{ id: string }>(cfg, "POST", "/customers", {
    name: c.name, cpfCnpj: onlyDigits(c.cpf), mobilePhone: phone, email: c.email || undefined, externalReference: c.ref, notificationDisabled: true,
  }, fetcher);
}

/**
 * Assinatura mensal no cartão. Sem os dados do cartão aqui: o cliente paga a
 * primeira fatura na página do Asaas e o cartão fica salvo para os próximos meses.
 */
export async function createCardSubscription(cfg: AsaasConfig, s: { customer: string; valueCents: number; nextDueDate: string; description: string; ref: string }, fetcher?: typeof fetch) {
  return call<{ id: string }>(cfg, "POST", "/subscriptions", {
    customer: s.customer, billingType: "CREDIT_CARD", value: s.valueCents / 100, nextDueDate: s.nextDueDate, cycle: "MONTHLY",
    description: s.description.slice(0, 500), externalReference: s.ref,
  }, fetcher);
}

type AsaasPayment = { id: string; invoiceUrl?: string; status: string; dueDate: string; value: number };
/** Link da fatura em aberto da assinatura (onde o cliente coloca o cartão). */
export async function openInvoiceUrl(cfg: AsaasConfig, subscriptionId: string, fetcher?: typeof fetch) {
  const res = await call<{ data: AsaasPayment[] }>(cfg, "GET", `/payments?subscription=${encodeURIComponent(subscriptionId)}&status=PENDING`, undefined, fetcher);
  const open = [...(res.data ?? [])].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  return open?.invoiceUrl ?? null;
}

export async function cancelSubscription(cfg: AsaasConfig, subscriptionId: string, fetcher?: typeof fetch) {
  await call(cfg, "DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`, undefined, fetcher);
}

export type AsaasEvent = {
  kind: "pago" | "vencido" | "estornado" | "removido";
  paymentId: string; subscriptionId: string | null; valueCents: number; dueDate: string; paidAt: string | null; billingType: string; invoiceUrl: string | null;
};
/** Notificação do webhook → evento que o CRM entende (ou null se não interessa). */
export function parseAsaasWebhook(body: unknown): AsaasEvent | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { event?: string; payment?: Record<string, unknown> };
  const p = b.payment;
  if (!p || typeof p.id !== "string") return null;
  const kind = ({ PAYMENT_CONFIRMED: "pago", PAYMENT_RECEIVED: "pago", PAYMENT_OVERDUE: "vencido", PAYMENT_REFUNDED: "estornado", PAYMENT_DELETED: "removido" } as const)[b.event ?? ""];
  if (!kind) return null;
  const date = (v: unknown) => typeof v === "string" && v ? v : null;
  return {
    kind, paymentId: p.id, subscriptionId: date(p.subscription), valueCents: Math.round(Number(p.value ?? 0) * 100), dueDate: String(p.dueDate ?? ""),
    paidAt: date(p.confirmedDate) ?? date(p.paymentDate) ?? date(p.clientPaymentDate), billingType: String(p.billingType ?? ""), invoiceUrl: date(p.invoiceUrl),
  };
}
