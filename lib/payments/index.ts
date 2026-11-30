// Gateway de pagamento. Cada provedor sabe criar uma cobrança (Pix ou cartão)
// e devolver o código Pix e o link de pagamento. A confirmação chega depois,
// pelo webhook do provedor (ou pelo botão "Simular pagamento" no modo simulado).
//
// Hoje só o modo "simulado" funciona. Para ligar o Asaas ou o Mercado Pago:
// criar a conta, guardar a chave da API como segredo do ambiente e implementar
// o provedor abaixo (criar cliente + cobrança; webhook marcando como pago).
import { fakePixCode } from "../crm/billing";

export type ProviderName = "simulado" | "asaas" | "mercadopago";
export type NewCharge = { id: string; amountCents: number; description: string; dueAt: string; customer: { name: string; phone: string; email?: string | null } };
export type CreatedCharge = { providerId: string; pixCode: string | null; payUrl: string | null };

export const PROVIDER_LABEL: Record<ProviderName, string> = { simulado: "Simulado (teste)", asaas: "Asaas", mercadopago: "Mercado Pago" };

export async function createCharge(provider: ProviderName, charge: NewCharge): Promise<CreatedCharge> {
  if (provider === "simulado") {
    return { providerId: `sim_${charge.id.slice(0, 8)}`, pixCode: fakePixCode(charge.id, charge.amountCents), payUrl: null };
  }
  throw new Error(`O gateway ${PROVIDER_LABEL[provider]} ainda não foi conectado. Crie a conta e envie a chave da API para ligar.`);
}
