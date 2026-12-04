// Quem pode fazer o quê, o que cada área enxerga e as contas dos planos.
// Funções puras: valem para o servidor e para o link de teste.

export type Role = "dono" | "recepcao" | "barbeiro" | "cliente";
export type Viewer = { role: Role; professionalId?: string | null; clientId?: string | null };

export const ROLE_LABEL: Record<Role, string> = { dono: "Dono", recepcao: "Recepção", barbeiro: "Barbeiro", cliente: "Cliente" };

const RECEPCAO = [
  "rodar_crm", "novo_cliente", "autorizacao_cliente", "novo_agendamento", "status_agendamento", "valor_agendamento",
  "nova_campanha", "responder", "enviar_mensagem", "assinar_plano", "registrar_pagamento", "cancelar_assinatura",
  "novo_bloqueio", "remover_bloqueio", "nova_espera", "marcar_espera", "remover_espera",
  "venda_produto", "entrada_estoque", "gerar_cobranca", "simular_pagamento", "cancelar_cobranca",
];
const BARBEIRO = ["rodar_crm", "novo_agendamento", "status_agendamento", "valor_agendamento", "novo_bloqueio", "remover_bloqueio", "venda_produto"];
const CLIENTE = ["novo_agendamento", "cancelar_meu_horario", "assinar_plano", "mensagem_cliente"];

/** O dono pode tudo. As outras áreas só o que a lista delas permite. */
export function can(role: Role, action: string) {
  if (role === "dono") return action !== "mensagem_cliente" && action !== "cancelar_meu_horario";
  if (role === "recepcao") return RECEPCAO.includes(action);
  if (role === "barbeiro") return BARBEIRO.includes(action);
  return CLIENTE.includes(action);
}

export type PaymentMethod = "pix" | "dinheiro" | "credito" | "debito" | "plano";
export const PAYMENT_LABEL: Record<PaymentMethod, string> = { pix: "Pix", dinheiro: "Dinheiro", credito: "Crédito", debito: "Débito", plano: "Plano" };

// ---------------------------------------------------------------------------
// Planos
// ---------------------------------------------------------------------------
export type PlanLike = {
  id: string; name: string; priceCents: number; serviceIds: string[]; quantity: number | null; discountPct: number; removedAt?: string | null;
  /** Quantidade de cada serviço por mês (null = ilimitado). Sem isso, vale "quantity" para todos juntos. */
  limits?: Record<string, number | null> | null;
  perks?: string[];
};

/** Linha do banco → plano pronto para usar (os campos JSON viram objetos). */
export function parsePlanRow<T extends { serviceIds: string; limits?: string | null; perks?: string | null }>(row: T) {
  const read = <V>(raw: string | null | undefined, fallback: V): V => { try { return raw ? JSON.parse(raw) as V : fallback; } catch { return fallback; } };
  return { ...row, serviceIds: read<string[]>(row.serviceIds, []), limits: read<Record<string, number | null> | null>(row.limits, null), perks: read<string[]>(row.perks, []) };
}

/** Quantos usos por mês o plano dá para este serviço (null = ilimitado, 0 = não inclui). */
export function planLimit(plan: PlanLike, serviceId: string): number | null {
  if (!plan.serviceIds.includes(serviceId)) return 0;
  if (plan.limits && serviceId in plan.limits) return plan.limits[serviceId];
  return plan.quantity;
}
export type SubLike = { id: string; clientId: string; planId: string; renewsAt: string; status: string; startedAt: string; lastPaidAt?: string | null; payMode?: string | null };
export type ApptLike = { id: string; clientId: string; startsAt: string; status: string; serviceId: string; subscriptionId?: string | null };

/** Mesmo dia, um mês depois (31/01 → 28/02). */
export function addMonth(iso: string, months = 1) {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

/** Situação da assinatura agora: em dia, atrasada (passou da renovação sem pagar) ou cancelada. */
export function subStatus(sub: SubLike, now: number) {
  if (sub.status === "cancelado") return "cancelado" as const;
  // Assinatura no cartão só vale depois que o cliente coloca o cartão e o 1º pagamento passa.
  if (sub.payMode === "cartao" && !sub.lastPaidAt) return "aguardando" as const;
  return Date.parse(sub.renewsAt) < now ? ("atrasado" as const) : ("ativo" as const);
}

/** Quantas vezes o plano foi usado no ciclo atual (do último pagamento até a renovação). */
export function planUsage(sub: SubLike, appointments: ApptLike[], serviceId?: string) {
  const end = Date.parse(sub.renewsAt);
  const start = Date.parse(addMonth(sub.renewsAt, -1));
  return appointments.filter((a) => a.subscriptionId === sub.id && a.status !== "cancelado" && a.status !== "faltou"
    && Date.parse(a.startsAt) >= start && Date.parse(a.startsAt) < end && (!serviceId || a.serviceId === serviceId)).length;
}

/** O plano do cliente cobre este serviço agora? Devolve quanto ainda resta e o desconto para o resto. */
export function coverage(clientId: string, serviceId: string, subs: SubLike[], plans: PlanLike[], appointments: ApptLike[], now: number) {
  for (const sub of subs) {
    if (sub.clientId !== clientId || subStatus(sub, now) !== "ativo") continue;
    const plan = plans.find((p) => p.id === sub.planId);
    if (!plan) continue;
    // Com quantidade por serviço, cada um tem a sua conta (ex.: 4 cortes e 2 barbas).
    const perService = !!plan.limits && serviceId in plan.limits;
    const used = planUsage(sub, appointments, perService ? serviceId : undefined);
    const limit = planLimit(plan, serviceId);
    const remaining = limit === null ? Infinity : Math.max(0, limit - used);
    const included = plan.serviceIds.includes(serviceId);
    return { sub, plan, used, remaining, covered: included && remaining > 0, discountPct: included ? 0 : plan.discountPct };
  }
  return null;
}

// ---------------------------------------------------------------------------
// O que cada área enxerga
// ---------------------------------------------------------------------------
type Row = { id: string } & Record<string, unknown>;
export type Scopable = {
  shop: unknown; settings?: unknown; clients: Row[]; services: Row[]; professionals: Row[]; appointments: Row[];
  messages: Row[]; campaigns: Row[]; plans: Row[]; subscriptions: Row[]; rules: Row[]; members: Row[];
  blocks?: Row[]; waitlist?: Row[]; products?: Row[]; stockMoves?: Row[]; charges?: Row[];
};

/**
 * Recorta os dados para a área de quem está vendo. O servidor manda só isso,
 * então uma área não consegue ver os dados de outra nem pelo navegador.
 */
export function scope<T extends Scopable>(data: T, viewer: Viewer): T & { viewer: Viewer } {
  if (viewer.role === "dono") return { ...data, viewer };
  if (viewer.role === "recepcao") return { ...data, rules: [], members: [], viewer };
  const none = { waitlist: [], products: [], stockMoves: [], charges: [] };
  const active = <R extends Row>(rows: R[]) => rows.filter((r) => !r.removedAt);
  if (viewer.role === "barbeiro") {
    const mine = data.appointments.filter((a) => a.professionalId === viewer.professionalId);
    const ids = new Set(mine.map((a) => a.clientId));
    return {
      ...data, settings: undefined, viewer,
      appointments: mine,
      clients: data.clients.filter((c) => ids.has(c.id)),
      professionals: data.professionals.filter((p) => p.id === viewer.professionalId || !p.removedAt).map((p) => ({ id: p.id, name: p.name, removedAt: p.removedAt ?? null, workHours: p.workHours ?? null, commissionPct: p.id === viewer.professionalId ? p.commissionPct : undefined })),
      subscriptions: data.subscriptions.filter((s) => ids.has(String(s.clientId))),
      messages: [], campaigns: [], rules: [], members: [], ...none,
      blocks: (data.blocks ?? []).filter((b) => b.professionalId === viewer.professionalId),
    };
  }
  // Cliente: só os próprios dados. Os horários dos outros chegam sem nome, só para mostrar o que está ocupado.
  const me = viewer.clientId;
  return {
    ...data, settings: undefined, viewer,
    clients: data.clients.filter((c) => c.id === me),
    services: active(data.services),
    professionals: active(data.professionals).map((p) => ({ id: p.id, name: p.name, workHours: p.workHours ?? null })),
    plans: active(data.plans),
    subscriptions: data.subscriptions.filter((s) => s.clientId === me),
    appointments: data.appointments.map((a) => a.clientId === me ? a : {
      id: `ocupado-${a.id}`, clientId: "", startsAt: a.startsAt, status: a.status, professionalId: a.professionalId,
      serviceId: "", serviceName: "", professionalName: "", durationMin: a.durationMin, priceCents: 0, busy: true,
    }),
    messages: data.messages.filter((m) => m.clientId === me && m.kind !== "automacao_interna"),
    campaigns: [], rules: [], members: [], ...none,
    // Bloqueios chegam sem o motivo: o cliente só precisa saber que o horário está fechado.
    blocks: (data.blocks ?? []).map((b) => ({ id: b.id, professionalId: b.professionalId, startsAt: b.startsAt, endsAt: b.endsAt, reason: "", kind: b.kind })),
    waitlist: (data.waitlist ?? []).filter((w) => w.clientId === me),
    charges: (data.charges ?? []).filter((c) => c.clientId === me),
  };
}

/** Horários livres de um barbeiro num dia, de 30 em 30 minutos, das 9h às 19h (horário de Brasília). */
export function freeSlots(day: string, durationMin: number, professionalId: string, appointments: { professionalId?: unknown; startsAt: string; durationMin?: unknown; status: string }[], now: number) {
  const out: string[] = [];
  const busy = appointments.filter((a) => a.professionalId === professionalId && (a.status === "agendado" || a.status === "confirmado"));
  for (let m = 9 * 60; m + durationMin <= 19 * 60 + 30; m += 30) {
    const hhmm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const start = Date.parse(`${day}T${hhmm}:00-03:00`);
    if (start < now + 30 * 60_000) continue;
    const end = start + durationMin * 60_000;
    const clash = busy.some((a) => { const s = Date.parse(a.startsAt); return start < s + Number(a.durationMin ?? 30) * 60_000 && s < end; });
    if (!clash) out.push(hhmm);
  }
  return out;
}
