// API do painel. Exige login (cabeçalhos de usuário da hospedagem).
// Cada pessoa entra na área dela (dono, recepção, barbeiro ou cliente),
// só faz o que essa área permite e só recebe os dados que ela pode ver.
import { CLOSED_SIGNUP, isAdmin } from "../../../lib/auth/platform";
import { and, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../../db";
import {
  appointments, blocks, charges, clients, crmRules, crmSettings, members, plans, products, professionals, services, stockMoves, subscriptions, waitlist,
} from "../../../db/schema";
import { createCharge, type ProviderName } from "../../../lib/payments";
import { parseHours, slotProblem, type Block } from "../../../lib/crm/schedule";
import { sql } from "drizzle-orm";
import { barbershops, crmMessages, paymentGateways, whatsappConnections } from "../../../db/schema";
import { identify, type Identity } from "../../../lib/auth/session";
import { cancelSubscription, checkKey, createCardSubscription, createCustomer, createWebhook, onlyDigits, openInvoiceUrl, validCpf } from "../../../lib/payments/asaas";
import { gatewayConfig, getGateway, publicGateway } from "../../../lib/payments/gateway";
import { cardLinkMessage, counterReminder, receiptMessage, renewAfterPayment, type PayMethod } from "../../../lib/crm/billing";
import { connectEvolution, dispatchPending, getConnection, publicConnection, refreshStatus } from "../../../lib/whatsapp/service";
import { DEFAULT_COLOR, normalizeHex } from "../../../lib/theme";
import { enabled as waServerReady } from "../../../lib/whatsapp/evolution";
import { waDisconnect, waSendText } from "../../../lib/whatsapp/provider";
import { setReceivedWebhook } from "../../../lib/whatsapp/zapi";
import { addMonth, can, coverage, parsePlanRow, scope, subStatus, type Role, type Viewer } from "../../../lib/crm/access";
import { canContact, TRIGGERS, type RuleTrigger } from "../../../lib/crm/engine";
import {
  accessFor, applyReply, rawAccessFor, getSettings, loadDashboard, resetWithDemo, runAutomations, seedDemo, sendCampaign, sendManual, uuid,
} from "../../../lib/crm/store";

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().uuid();
const money = z.number().int().min(0).max(10_000_000);
const phone = z.string().trim().max(30).transform((s) => s.replace(/\D/g, "")).refine((s) => /^\d{10,13}$/.test(s), "Telefone inválido");
const birthday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().or(z.literal("").transform(() => null));
const email = z.string().trim().toLowerCase().email().max(200).nullable().or(z.literal("").transform(() => null));
const file = z.object({
  type: z.enum(["image", "video", "audio", "document"]), url: z.string().startsWith("/api/painel/arquivo?k=").max(600),
  name: z.string().max(200), size: z.number().int().min(0), mime: z.string().max(120), duration: z.number().min(0).max(3600).optional(),
});
const attachment = z.discriminatedUnion("type", [
  file,
  z.object({ type: z.literal("location"), label: z.string().trim().min(1).max(300), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }),
]);
const trigger = z.enum(Object.keys(TRIGGERS) as [RuleTrigger, ...RuleTrigger[]]);
const rule = {
  name: text(80), trigger, offset: z.number().int().min(0).max(365), serviceId: id.nullable().optional(), professionalId: id.nullable().optional(),
  message: text(1000), enabled: z.boolean(),
};
const plan = {
  name: text(80), description: z.string().trim().max(200).default(""), priceCents: money,
  serviceIds: z.array(id).max(30), quantity: z.number().int().min(1).max(100).nullable(), discountPct: z.number().int().min(0).max(100),
  limits: z.record(id, z.number().int().min(1).max(100).nullable()).optional(),
  perks: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
};

const planPay = z.enum(["pix_balcao", "dinheiro", "cartao_maquininha"]);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const product = { name: text(80), priceCents: money, costCents: money, minStock: z.number().int().min(0).max(100000) };
const payMethod = z.enum(["pix", "dinheiro", "credito", "debito"]);

const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("salvar_expediente"), professionalId: id, hours: z.record(z.enum(["0", "1", "2", "3", "4", "5", "6"]), z.tuple([hhmm, hhmm]).nullable()) }),
  z.object({ action: z.literal("novo_bloqueio"), professionalId: id, startsAt: z.string().datetime(), endsAt: z.string().datetime(), reason: z.string().trim().max(120).default(""), kind: z.enum(["bloqueio", "folga"]) }),
  z.object({ action: z.literal("remover_bloqueio"), blockId: id }),
  z.object({ action: z.literal("nova_espera"), clientId: id, serviceId: id, professionalId: id.nullable(), day, from: hhmm, to: hhmm }),
  z.object({ action: z.literal("marcar_espera"), entryId: id, professionalId: id, startsAt: z.string().datetime() }),
  z.object({ action: z.literal("remover_espera"), entryId: id }),
  z.object({ action: z.literal("novo_produto"), ...product, stock: z.number().int().min(0).max(100000) }),
  z.object({ action: z.literal("editar_produto"), productId: id, ...product }),
  z.object({ action: z.literal("remover_produto"), productId: id }),
  z.object({ action: z.literal("entrada_estoque"), productId: id, qty: z.number().int().min(1).max(10000), costCents: money.optional() }),
  z.object({ action: z.literal("venda_produto"), productId: id, qty: z.number().int().min(1).max(100), clientId: id.nullable().optional(), appointmentId: id.nullable().optional(), paymentMethod: payMethod }),
  z.object({ action: z.literal("salvar_cobranca"), billingEnabled: z.boolean(), billingDaysBefore: z.number().int().min(0).max(15) }),
  z.object({ action: z.enum(["simular_pagamento", "cancelar_cobranca"]), chargeId: id }),
  z.object({ action: z.literal("gerar_cobranca"), subscriptionId: id }),
  z.object({ action: z.literal("whatsapp_salvar"), instanceId: text(120), token: text(200), clientToken: text(200) }),
  z.object({ action: z.enum(["whatsapp_conectar", "whatsapp_status", "whatsapp_desconectar", "whatsapp_reenviar"]) }),
  z.object({ action: z.literal("whatsapp_teste"), phone }),
  z.object({ action: z.literal("tema_salvar"), color: z.string().max(9).nullable() }),
  z.object({ action: z.literal("criar_barbearia"), name: text(80) }),
  z.object({ action: z.literal("dados_exemplo") }),
  z.object({ action: z.literal("reiniciar_exemplo") }),
  z.object({ action: z.literal("rodar_crm") }),
  z.object({
    action: z.literal("salvar_config"),
    reminderEnabled: z.boolean(), reminderMinutes: z.number().int().min(5).max(240), reminderTemplate: text(600),
    returnEnabled: z.boolean(), returnGraceDays: z.number().int().min(0).max(30), returnMinVisits: z.number().int().min(2).max(10), returnTemplate: text(600),
    birthdayEnabled: z.boolean(), birthdayDiscount: text(40), birthdayTemplate: text(600),
  }),
  z.object({ action: z.literal("novo_cliente"), name: text(120), phone, birthday, consent: z.boolean(), email: email.optional() }),
  z.object({ action: z.literal("autorizacao_cliente"), clientId: id, consent: z.boolean() }),
  z.object({ action: z.literal("email_cliente"), clientId: id, email }),
  z.object({ action: z.literal("novo_servico"), name: text(80), durationMin: z.number().int().min(5).max(480), priceCents: money }),
  z.object({ action: z.literal("novo_profissional"), name: text(80), commissionPct: z.number().int().min(0).max(100).optional(), email: email.optional() }),
  z.object({ action: z.literal("equipe_barbeiro"), professionalId: id, commissionPct: z.number().int().min(0).max(100), email }),
  z.object({ action: z.enum(["remover_profissional", "reativar_profissional"]), professionalId: id }),
  z.object({ action: z.enum(["remover_servico", "reativar_servico"]), serviceId: id }),
  z.object({ action: z.literal("convidar_recepcao"), name: text(80), email: z.string().trim().toLowerCase().email().max(200) }),
  z.object({ action: z.literal("remover_membro"), memberId: id }),
  z.object({
    action: z.literal("novo_agendamento"), clientId: id, serviceId: id, professionalId: id, startsAt: z.string().datetime(),
    priceCents: money.nullable().optional(), referencePhoto: file.optional(),
    // Serviços a mais no mesmo atendimento (ex.: sobrancelha + risquinho), em sequência.
    extraServiceIds: z.array(id).max(5).optional(),
  }),
  z.object({
    action: z.literal("status_agendamento"), appointmentId: id, status: z.enum(["agendado", "confirmado", "concluido", "cancelado", "faltou"]),
    priceCents: money.optional(), paymentMethod: z.enum(["pix", "dinheiro", "credito", "debito"]).optional(), usePlan: z.boolean().optional(),
  }),
  z.object({ action: z.literal("valor_agendamento"), appointmentId: id, priceCents: money }),
  z.object({ action: z.literal("cancelar_meu_horario"), appointmentId: id }),
  z.object({ action: z.literal("nova_campanha"), name: text(80), message: text(600), segment: z.enum(["todos", "inativos", "frequentes", "aniversariantes_mes", "assinantes", "sem_plano"]) }),
  z.object({ action: z.literal("responder"), messageId: id, reply: z.enum(["confirmar", "cancelar", "parar"]) }),
  z.object({ action: z.literal("enviar_mensagem"), clientId: id, body: z.string().trim().max(1000).default(""), attachment: attachment.optional() }),
  z.object({ action: z.literal("mensagem_cliente"), body: z.string().trim().max(1000).default(""), attachment: attachment.optional() }),
  z.object({ action: z.literal("nova_regra"), ...rule }),
  z.object({ action: z.literal("editar_regra"), ruleId: id, ...rule }),
  z.object({ action: z.literal("remover_regra"), ruleId: id }),
  z.object({ action: z.literal("novo_plano"), ...plan }),
  z.object({ action: z.literal("editar_plano"), planId: id, ...plan }),
  z.object({ action: z.literal("remover_plano"), planId: id }),
  z.object({
    action: z.literal("assinar_plano"), planId: id, clientId: id.optional(),
    // balcao: paga na barbearia (method = como pagou agora, ou vazio se paga depois). cartao: cobrança automática no Asaas.
    payMode: z.enum(["balcao", "cartao"]).default("balcao"), method: planPay.optional(), cpf: z.string().max(20).optional(),
  }),
  z.object({ action: z.literal("registrar_pagamento"), subscriptionId: id, method: planPay.default("pix_balcao") }),
  z.object({ action: z.literal("assinatura_cartao"), subscriptionId: id, cpf: z.string().max(20).optional() }),
  z.object({ action: z.literal("reenviar_link_cartao"), subscriptionId: id }),
  z.object({ action: z.literal("gateway_salvar"), apiKey: text(300), env: z.enum(["producao", "sandbox"]) }),
  z.object({ action: z.literal("gateway_desconectar") }),
  z.object({ action: z.literal("cancelar_assinatura"), subscriptionId: id }),
]);

class UserError extends Error {}
const ROLES: Role[] = ["dono", "recepcao", "barbeiro", "cliente"];



/** O dono pode ver o painel como outra área ("Ver como"), para conferir o que cada um enxerga. */
function previewAs(real: Viewer, como: unknown, comoId: unknown): Viewer {
  if (real.role !== "dono" || typeof como !== "string" || !ROLES.includes(como as Role) || como === "dono") return real;
  const role = como as Role;
  const ref = typeof comoId === "string" ? comoId : null;
  return { role, professionalId: role === "barbeiro" ? ref : null, clientId: role === "cliente" ? ref : null };
}

async function state(id: Identity, como?: unknown, comoId?: unknown) {
  const db = getDb();
  const raw = await rawAccessFor(db, id);
  const access = raw && (raw.support || !raw.shop.blockedAt) ? raw : null;
  // Sem barbearia liberada: a tela explica (bloqueada, sem acesso ou administrador).
  if (!access) return { shop: null, blocked: !!raw, admin: isAdmin(id), me: id.kind === "equipe" ? { name: id.name, email: id.email } : null };
  // Cada abertura do painel também roda o CRM, para nada ficar parado
  // enquanto não houver um agendador externo chamando /api/crm/run.
  await runAutomations(db, access.shop);
  const viewer = previewAs(access.viewer, como, comoId);
  const staff = viewer.role === "dono" || viewer.role === "recepcao";
  const whatsapp = staff ? publicConnection(await getConnection(db, access.shop.id)) : null;
  const gw = await getGateway(db, access.shop.id);
  // O cliente só fica sabendo se dá para pagar no cartão; a chave nunca sai do servidor.
  const gateway = viewer.role === "dono" ? publicGateway(gw) : null;
  // waServer: a Barbermark tem o servidor de WhatsApp próprio; aí o dono só lê o QR code.
  const dash = await loadDashboard(db, access.shop);
  // O navegador só recebe o que a tela usa da barbearia (nada de ids internos do dono).
  const { id: shopId, name, timezone, slug, themeColor } = access.shop;
  return { ...scope({ ...dash, shop: { id: shopId, name, timezone, slug, themeColor } }, viewer), realRole: access.viewer.role, whatsapp, waServer: viewer.role === "dono" && waServerReady(), gateway, cardEnabled: !!gw,
    slug: access.shop.slug ?? null, support: access.support ? { shopName: access.shop.name, blocked: !!access.shop.blockedAt } : null, me: id.kind === "equipe" ? { name: id.name, email: id.email, viaChatGPT: id.viaChatGPT } : null };
}

function failure(error: unknown) {
  if (error instanceof UserError) return Response.json({ error: error.message }, { status: 400 });
  const message = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}` : "";
  if (message.includes("no such table") || message.includes("no such column")) {
    return Response.json({ error: "O banco ainda não tem as tabelas do painel. Publique o site para aplicar as migrations." }, { status: 503 });
  }
  console.error("Falha no painel Barbermark", error);
  return Response.json({ error: "Algo deu errado. Tente novamente." }, { status: 500 });
}

export async function GET(req: Request) {
  const id = await identify(getDb(), req).catch(() => null);
  if (!id) return Response.json({ error: "Faça login para acessar o painel." }, { status: 401 });
  const q = new URL(req.url).searchParams;
  try {
    return Response.json(await state(id, q.get("como"), q.get("comoId")));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  const id = await identify(getDb(), req).catch(() => null);
  if (!id) return Response.json({ error: "Faça login para acessar o painel." }, { status: 401 });
  const email = id.kind === "equipe" ? id.email : null;
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const body = await req.text();
  if (body.length > 16384) return Response.json({ error: "Dados muito longos." }, { status: 413 });
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(body); } catch { return Response.json({ error: "Dados inválidos." }, { status: 400 }); }
  const parsed = actions.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return Response.json({ error: `Confira os campos${issue?.path.length ? ` (${issue.path.join(".")})` : ""}.` }, { status: 400 });
  }
  const input = parsed.data;

  try {
    const db = getDb();
    // Barbearia nova só nasce no painel da Barbermark (/admin).
    if (input.action === "criar_barbearia") return Response.json({ error: CLOSED_SIGNUP }, { status: 403 });
    const access = await accessFor(db, id);
    if (!access) throw new UserError("Cadastre sua barbearia primeiro.");
    const { shop } = access;
    const viewer = previewAs(access.viewer, raw._como, raw._comoId);
    if (!can(viewer.role, input.action)) return Response.json({ error: "Sua área não tem permissão para isso." }, { status: 403 });
    const nowIso = new Date().toISOString();
    const mine = <T extends { shopId: unknown; id: unknown }>(table: T, rowId: string) =>
      and(eq(table.shopId as never, shop.id), eq(table.id as never, rowId));
    /** Expediente, folga, bloqueio e conflito. A equipe pode encaixar fora do expediente; o cliente não. */
    const checkSlot = async (pro: typeof professionals.$inferSelect, start: number, durationMin: number) => {
      const [blockRows, busy] = await Promise.all([
        db.select().from(blocks).where(and(eq(blocks.shopId, shop.id), eq(blocks.professionalId, pro.id))),
        db.select({ id: appointments.id, professionalId: appointments.professionalId, startsAt: appointments.startsAt, status: appointments.status, durationMin: services.durationMin })
          .from(appointments).innerJoin(services, eq(services.id, appointments.serviceId))
          .where(and(eq(appointments.shopId, shop.id), eq(appointments.professionalId, pro.id), inArray(appointments.status, ["agendado", "confirmado"]))),
      ]);
      const problem = slotProblem(pro.id, start, durationMin, parseHours(pro.workHours), blockRows as Block[], busy);
      if (problem && (viewer.role === "cliente" || !problem.startsWith("Fora do expediente"))) throw new UserError(`${pro.name}: ${problem}`);
    };
    /** O código (cliente, serviço, barbeiro) é mesmo desta barbearia? Sem isso, dava para gravar um de outra. */
    const own = async (table: typeof clients | typeof services | typeof professionals, rowId: string | null | undefined, what: string) => {
      if (!rowId) return;
      const [row] = await db.select({ id: table.id }).from(table).where(mine(table, rowId)).limit(1);
      if (!row) throw new UserError(`${what} não encontrado.`);
    };
    const loadAppt = async (apptId: string) => {
      const [a] = await db.select().from(appointments).where(mine(appointments, apptId)).limit(1);
      if (!a) throw new UserError("Atendimento não encontrado.");
      if (viewer.role === "barbeiro" && a.professionalId !== viewer.professionalId) throw new UserError("Esse atendimento é de outro barbeiro.");
      if (viewer.role === "cliente" && a.clientId !== viewer.clientId) throw new UserError("Esse horário não é seu.");
      return a;
    };

    /** Cobrança paga: baixa e, se for de plano, a assinatura vai para o próximo ciclo. */
    const markPaid = async (c: typeof charges.$inferSelect) => {
      await db.update(charges).set({ status: "pago", paidAt: nowIso }).where(mine(charges, c.id));
      if (c.subscriptionId) {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, c.subscriptionId)).limit(1);
        if (x && x.renewsAt.slice(0, 10) === c.dueAt.slice(0, 10)) {
          await db.update(subscriptions).set({ renewsAt: renewAfterPayment(x, Date.now(), addMonth), lastPaidAt: nowIso }).where(mine(subscriptions, x.id));
        }
      }
    };

    /** Plano pago no balcão: baixa o ciclo, registra no caixa e manda o recibo pelo WhatsApp. */
    const payAtCounter = async (x: typeof subscriptions.$inferSelect, method: PayMethod) => {
      const [[p], [client]] = await Promise.all([
        db.select().from(plans).where(mine(plans, x.planId)).limit(1),
        db.select().from(clients).where(mine(clients, x.clientId)).limit(1),
      ]);
      const until = renewAfterPayment(x, Date.now(), addMonth);
      const open = await db.select().from(charges).where(and(eq(charges.shopId, shop.id), eq(charges.subscriptionId, x.id), eq(charges.status, "pendente")));
      const cycle = open.find((c) => c.dueAt.slice(0, 10) === x.renewsAt.slice(0, 10));
      await db.batch([
        db.update(subscriptions).set({ renewsAt: until, lastPaidAt: nowIso }).where(mine(subscriptions, x.id)),
        cycle
          ? db.update(charges).set({ status: "pago", paidAt: nowIso, method }).where(mine(charges, cycle.id))
          : db.insert(charges).values({ id: uuid(), shopId: shop.id, clientId: x.clientId, subscriptionId: x.id, amountCents: p?.priceCents ?? 0,
            description: `${p?.name ?? "Plano"} · pago no balcão`, status: "pago", dueAt: x.renewsAt, paidAt: nowIso, provider: "balcao", method, createdAt: nowIso }),
      ]);
      if (p && client && canContact(client)) await sendManual(db, shop.id, client.id, receiptMessage(client.name.split(" ")[0], p.name, p.priceCents, method, until));
    };

    /** Coloca a assinatura no cartão (Asaas) e manda o link seguro para o cliente cadastrar o cartão. */
    const startCard = async (x: typeof subscriptions.$inferSelect, cpfInput: string | undefined, firstDue: string) => {
      const gw = await getGateway(db, shop.id);
      if (!gw) throw new UserError("Conecte o Asaas em Planos e cobranças → Cartão de crédito para receber no cartão.");
      const cfg = gatewayConfig(gw);
      const [[p], [client]] = await Promise.all([
        db.select().from(plans).where(mine(plans, x.planId)).limit(1),
        db.select().from(clients).where(mine(clients, x.clientId)).limit(1),
      ]);
      if (!p || !client) throw new UserError("Plano ou cliente não encontrado.");
      const cpf = onlyDigits(cpfInput || client.cpf || "");
      if (!validCpf(cpf)) throw new UserError("Para cobrar no cartão, informe um CPF válido do cliente.");
      try {
        let customer = client.gatewayCustomerId;
        if (!customer) {
          customer = (await createCustomer(cfg, { name: client.name, cpf, phone: client.phone, email: client.email, ref: client.id })).id;
        }
        await db.update(clients).set({ cpf, gatewayCustomerId: customer }).where(mine(clients, client.id));
        const created = await createCardSubscription(cfg, { customer, valueCents: p.priceCents, nextDueDate: firstDue.slice(0, 10), description: `${p.name} · ${shop.name}`, ref: x.id });
        const url = await openInvoiceUrl(cfg, created.id);
        await db.update(subscriptions).set({ payMode: "cartao", gatewaySubId: created.id, payUrl: url }).where(mine(subscriptions, x.id));
        if (url && canContact(client)) await sendManual(db, shop.id, client.id, cardLinkMessage(client.name.split(" ")[0], p.name, p.priceCents, url));
        return url;
      } catch (e) {
        if (e instanceof UserError) throw e;
        throw new UserError(e instanceof Error ? e.message : "O Asaas recusou a assinatura.");
      }
    };

    switch (input.action) {
      case "dados_exemplo":
        if (!(await seedDemo(db, shop))) throw new UserError("Os dados de exemplo só podem ser criados numa barbearia sem clientes.");
        break;
      case "reiniciar_exemplo":
        await resetWithDemo(db, shop);
        break;
      case "rodar_crm":
        break; // state() abaixo já roda o CRM
      case "salvar_config": {
        const { action: _a, ...values } = input;
        await db.update(crmSettings).set(values).where(eq(crmSettings.shopId, shop.id));
        break;
      }
      case "novo_cliente":
        await db.insert(clients).values({
          id: uuid(), shopId: shop.id, name: input.name, phone: input.phone, birthday: input.birthday,
          consent: input.consent, email: input.email ?? null, createdAt: nowIso,
        });
        break;
      case "autorizacao_cliente":
        await db.update(clients).set({ consent: input.consent, ...(input.consent ? { optedOutAt: null } : {}) }).where(mine(clients, input.clientId));
        break;
      case "email_cliente":
        await db.update(clients).set({ email: input.email }).where(mine(clients, input.clientId));
        break;
      case "novo_servico":
        await db.insert(services).values({ id: uuid(), shopId: shop.id, name: input.name, durationMin: input.durationMin, priceCents: input.priceCents });
        break;
      case "novo_profissional":
        await db.insert(professionals).values({ id: uuid(), shopId: shop.id, name: input.name, commissionPct: input.commissionPct ?? 40, email: input.email ?? null });
        break;
      case "equipe_barbeiro": {
        const [pro] = await db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1);
        if (!pro) throw new UserError("Barbeiro não encontrado.");
        // Trocou o e-mail? A conta antiga perde o acesso; manda um convite novo.
        const changed = (pro.email ?? "").toLowerCase() !== (input.email ?? "").toLowerCase();
        await db.update(professionals).set({ commissionPct: input.commissionPct, email: input.email, ...(changed ? { userId: null } : {}) })
          .where(mine(professionals, input.professionalId));
        break;
      }
      case "convidar_recepcao":
        await db.insert(members).values({ id: uuid(), shopId: shop.id, name: input.name, email: input.email, role: "recepcao", createdAt: nowIso })
          .onConflictDoNothing();
        break;
      case "remover_membro":
        await db.delete(members).where(mine(members, input.memberId));
        break;
      case "novo_agendamento": {
        if (viewer.role === "cliente" && input.clientId !== viewer.clientId) throw new UserError("Você só pode marcar horário para você.");
        if (viewer.role === "barbeiro" && input.professionalId !== viewer.professionalId) throw new UserError("Você só pode marcar na sua agenda.");
        const [[client], [service], [professional]] = await Promise.all([
          db.select().from(clients).where(mine(clients, input.clientId)).limit(1),
          db.select().from(services).where(mine(services, input.serviceId)).limit(1),
          db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1),
        ]);
        if (!client || !service || !professional) throw new UserError("Cliente, serviço ou profissional não encontrado.");
        if (professional.removedAt) throw new UserError(`${professional.name} não faz mais parte da equipe.`);
        if (service.removedAt) throw new UserError(`${service.name} não é mais oferecido.`);
        const startsAt = new Date(input.startsAt);
        if (viewer.role === "cliente" && startsAt.getTime() < Date.now() + 15 * 60_000) throw new UserError("Escolha um horário a partir de agora.");
        const extraIds = [...new Set(input.extraServiceIds ?? [])].filter((x) => x !== service.id);
        const extras = extraIds.length ? await db.select().from(services).where(and(eq(services.shopId, shop.id), inArray(services.id, extraIds))) : [];
        if (extras.length !== extraIds.length || extras.some((x) => x.removedAt)) throw new UserError("Um dos serviços escolhidos não é mais oferecido.");
        const chain = [service, ...extraIds.map((x) => extras.find((e) => e.id === x)!)];
        // Confere o tempo total de uma vez: o barbeiro precisa estar livre do começo ao fim.
        const total = chain.reduce((sum, x) => sum + x.durationMin, 0);
        await checkSlot(professional, startsAt.getTime(), total);
        let at = startsAt.getTime();
        await db.insert(appointments).values(chain.map((x, i) => {
          const row = {
            id: uuid(), shopId: shop.id, clientId: client.id, serviceId: x.id, professionalId: professional.id,
            startsAt: new Date(at).toISOString(), status: "agendado", priceCents: viewer.role === "cliente" || i > 0 ? null : input.priceCents ?? null,
            referencePhoto: input.referencePhoto && i === 0 ? JSON.stringify(input.referencePhoto) : null, createdAt: nowIso,
          };
          at += x.durationMin * 60_000;
          return row;
        }));
        break;
      }
      case "remover_profissional": {
        const [pro] = await db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1);
        if (!pro) throw new UserError("Barbeiro não encontrado.");
        const future = await db.select({ id: appointments.id }).from(appointments).where(and(
          eq(appointments.shopId, shop.id), eq(appointments.professionalId, pro.id),
          inArray(appointments.status, ["agendado", "confirmado"]), gt(appointments.startsAt, nowIso)));
        if (future.length) {
          throw new UserError(`${pro.name} ainda tem ${future.length} horário${future.length > 1 ? "s" : ""} marcado${future.length > 1 ? "s" : ""}. Passe para outro barbeiro ou cancele antes de remover.`);
        }
        await db.update(professionals).set({ removedAt: nowIso }).where(mine(professionals, pro.id));
        break;
      }
      case "reativar_profissional":
        await db.update(professionals).set({ removedAt: null }).where(mine(professionals, input.professionalId));
        break;
      case "remover_servico":
        await db.update(services).set({ removedAt: nowIso }).where(mine(services, input.serviceId));
        break;
      case "reativar_servico":
        await db.update(services).set({ removedAt: null }).where(mine(services, input.serviceId));
        break;
      case "status_agendamento": {
        const appt = await loadAppt(input.appointmentId);
        const set: Partial<typeof appointments.$inferInsert> = { status: input.status };
        if (input.priceCents !== undefined) set.priceCents = input.priceCents;
        if (input.status === "concluido") {
          if (input.usePlan) {
            const [planRows, subRows, apptRows] = await Promise.all([
              db.select().from(plans).where(eq(plans.shopId, shop.id)),
              db.select().from(subscriptions).where(eq(subscriptions.shopId, shop.id)),
              db.select().from(appointments).where(and(eq(appointments.shopId, shop.id), eq(appointments.clientId, appt.clientId))),
            ]);
            const cov = coverage(appt.clientId, appt.serviceId, subRows, planRows.map(parsePlanRow), apptRows, Date.now());
            if (!cov?.covered) throw new UserError("O plano do cliente não cobre esse serviço agora.");
            Object.assign(set, { subscriptionId: cov.sub.id, priceCents: 0, paymentMethod: "plano" });
          } else if (input.paymentMethod) {
            set.paymentMethod = input.paymentMethod;
          }
        }
        await db.update(appointments).set(set).where(mine(appointments, appt.id));
        break;
      }
      case "valor_agendamento":
        await loadAppt(input.appointmentId);
        await db.update(appointments).set({ priceCents: input.priceCents }).where(mine(appointments, input.appointmentId));
        break;
      case "cancelar_meu_horario": {
        const appt = await loadAppt(input.appointmentId);
        if (!["agendado", "confirmado"].includes(appt.status) || Date.parse(appt.startsAt) < Date.now()) throw new UserError("Esse horário não pode mais ser cancelado.");
        await db.update(appointments).set({ status: "cancelado" }).where(mine(appointments, appt.id));
        break;
      }
      case "nova_campanha": {
        const { action: _a, ...campaign } = input;
        await sendCampaign(db, shop, campaign);
        break;
      }
      case "enviar_mensagem":
        if (!input.body && !input.attachment) throw new UserError("Escreva uma mensagem ou anexe algo.");
        if (!(await sendManual(db, shop.id, input.clientId, input.body, new Date(), input.attachment ? JSON.stringify(input.attachment) : null))) {
          throw new UserError("Cliente não encontrado.");
        }
        break;
      case "mensagem_cliente":
        if (!input.body && !input.attachment) throw new UserError("Escreva uma mensagem ou anexe algo.");
        await sendManual(db, shop.id, viewer.clientId!, input.body, new Date(), input.attachment ? JSON.stringify(input.attachment) : null, "cliente");
        break;
      case "responder":
        if (!(await applyReply(db, shop.id, input.messageId, input.reply))) throw new UserError("Mensagem não encontrada.");
        break;
      case "nova_regra":
      case "editar_regra": {
        await own(services, input.serviceId, "Serviço");
        await own(professionals, input.professionalId, "Barbeiro");
        const values = {
          name: input.name, trigger: input.trigger, offset: input.offset, serviceId: input.serviceId ?? null,
          professionalId: input.professionalId ?? null, message: input.message, enabled: input.enabled,
        };
        if (input.action === "nova_regra") await db.insert(crmRules).values({ id: uuid(), shopId: shop.id, createdAt: nowIso, ...values });
        else await db.update(crmRules).set(values).where(mine(crmRules, input.ruleId));
        break;
      }
      case "remover_regra":
        await db.delete(crmRules).where(mine(crmRules, input.ruleId));
        break;
      case "novo_plano":
      case "editar_plano": {
        const perks = input.perks ?? [];
        for (const sid of input.serviceIds) await own(services, sid, "Serviço");
        if (!input.serviceIds.length && !perks.length) throw new UserError("Coloque pelo menos um serviço ou escreva um benefício no plano.");
        const limits = input.limits ? Object.fromEntries(input.serviceIds.map((s) => [s, input.limits![s] ?? null])) : null;
        const values = {
          name: input.name, description: input.description, priceCents: input.priceCents, serviceIds: JSON.stringify(input.serviceIds),
          quantity: input.quantity, discountPct: input.discountPct, limits: limits ? JSON.stringify(limits) : null, perks: JSON.stringify(perks),
        };
        if (input.action === "novo_plano") await db.insert(plans).values({ id: uuid(), shopId: shop.id, createdAt: nowIso, ...values });
        else await db.update(plans).set(values).where(mine(plans, input.planId));
        break;
      }
      case "remover_plano":
        await db.update(plans).set({ removedAt: nowIso }).where(mine(plans, input.planId));
        break;
      case "assinar_plano": {
        const clientId = viewer.role === "cliente" ? viewer.clientId! : input.clientId;
        if (!clientId) throw new UserError("Escolha o cliente.");
        await own(clients, clientId, "Cliente");
        const [[p], current] = await Promise.all([
          db.select().from(plans).where(mine(plans, input.planId)).limit(1),
          db.select().from(subscriptions).where(and(eq(subscriptions.shopId, shop.id), eq(subscriptions.clientId, clientId))),
        ]);
        if (!p || p.removedAt) throw new UserError("Plano não encontrado.");
        if (current.some((x) => subStatus(x, Date.now()) !== "cancelado")) throw new UserError("Esse cliente já tem um plano ativo.");
        if (input.payMode === "cartao" && !(await getGateway(db, shop.id))) throw new UserError("A barbearia ainda não recebe cartão pelo app. Escolha pagar no balcão.");
        const subId = uuid();
        await db.insert(subscriptions).values({
          id: subId, shopId: shop.id, clientId, planId: p.id, startedAt: nowIso, renewsAt: addMonth(nowIso),
          lastPaidAt: null, status: "ativo", payMode: input.payMode,
        });
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, subId)).limit(1);
        if (input.payMode === "cartao") {
          try { await startCard(x, input.cpf, nowIso); }
          catch (e) { await db.delete(subscriptions).where(mine(subscriptions, subId)); throw e; }
        } else if (input.method && viewer.role !== "cliente") {
          await payAtCounter(x, input.method);
        }
        break;
      }
      case "registrar_pagamento": {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, input.subscriptionId)).limit(1);
        if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
        await payAtCounter(x, input.method);
        break;
      }
      case "assinatura_cartao": {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, input.subscriptionId)).limit(1);
        if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
        if (viewer.role === "cliente" && x.clientId !== viewer.clientId) throw new UserError("Essa assinatura não é sua.");
        if (x.gatewaySubId) throw new UserError("Essa assinatura já está no cartão.");
        // Quem já pagou este mês começa a pagar no cartão na próxima renovação.
        await startCard(x, input.cpf, x.lastPaidAt ? x.renewsAt : nowIso);
        break;
      }
      case "reenviar_link_cartao": {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, input.subscriptionId)).limit(1);
        const gw = await getGateway(db, shop.id);
        if (!x?.gatewaySubId || !gw) throw new UserError("Essa assinatura não está no cartão.");
        const url = await openInvoiceUrl(gatewayConfig(gw), x.gatewaySubId).catch(() => x.payUrl);
        if (!url) throw new UserError("Não há fatura em aberto: o cartão já está em dia.");
        const [[p], [client]] = await Promise.all([db.select().from(plans).where(mine(plans, x.planId)).limit(1), db.select().from(clients).where(mine(clients, x.clientId)).limit(1)]);
        await db.update(subscriptions).set({ payUrl: url }).where(mine(subscriptions, x.id));
        if (p && client) await sendManual(db, shop.id, client.id, cardLinkMessage(client.name.split(" ")[0], p.name, p.priceCents, url));
        break;
      }
      case "cancelar_assinatura": {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, input.subscriptionId)).limit(1);
        if (x?.gatewaySubId) {
          const gw = await getGateway(db, shop.id);
          if (gw) { try { await cancelSubscription(gatewayConfig(gw), x.gatewaySubId); } catch (e) { throw new UserError(`Não deu para cancelar no Asaas: ${e instanceof Error ? e.message : "erro"}`); } }
        }
        await db.update(subscriptions).set({ status: "cancelado" }).where(mine(subscriptions, input.subscriptionId));
        break;
      }
      case "gateway_salvar": {
        const cfg = { apiKey: input.apiKey, env: input.env };
        try { await checkKey(cfg); } catch (e) { throw new UserError(e instanceof Error ? e.message : "Chave do Asaas inválida."); }
        const current = await getGateway(db, shop.id);
        const webhookToken = current?.webhookToken ?? (uuid() + uuid()).replace(/-/g, "");
        let webhookOk = false, lastError: string | null = null;
        try {
          await createWebhook(cfg, `${new URL(req.url).origin}/api/pagamentos/asaas?s=${webhookToken}`, webhookToken, email ?? "");
          webhookOk = true;
        } catch (e) {
          lastError = `Webhook: ${e instanceof Error ? e.message : "erro"}`;
        }
        const values = { provider: "asaas", env: input.env, apiKey: input.apiKey, webhookOk, lastError, updatedAt: nowIso };
        if (current) await db.update(paymentGateways).set(values).where(eq(paymentGateways.shopId, shop.id));
        else await db.insert(paymentGateways).values({ shopId: shop.id, webhookToken, ...values });
        break;
      }
      case "gateway_desconectar":
        await db.delete(paymentGateways).where(eq(paymentGateways.shopId, shop.id));
        break;
      case "salvar_expediente":
        await db.update(professionals).set({ workHours: JSON.stringify(input.hours) }).where(mine(professionals, input.professionalId));
        break;
      case "novo_bloqueio":
        await own(professionals, input.professionalId, "Barbeiro");
        if (viewer.role === "barbeiro" && input.professionalId !== viewer.professionalId) throw new UserError("Você só pode bloquear a sua agenda.");
        if (Date.parse(input.endsAt) <= Date.parse(input.startsAt)) throw new UserError("O fim precisa ser depois do começo.");
        await db.insert(blocks).values({ id: uuid(), shopId: shop.id, professionalId: input.professionalId, startsAt: input.startsAt, endsAt: input.endsAt, reason: input.reason, kind: input.kind, createdAt: nowIso });
        break;
      case "remover_bloqueio": {
        const [b] = await db.select().from(blocks).where(mine(blocks, input.blockId)).limit(1);
        if (!b) throw new UserError("Bloqueio não encontrado.");
        if (viewer.role === "barbeiro" && b.professionalId !== viewer.professionalId) throw new UserError("Esse bloqueio é de outro barbeiro.");
        await db.delete(blocks).where(mine(blocks, b.id));
        break;
      }
      case "nova_espera":
        await own(clients, input.clientId, "Cliente");
        await own(services, input.serviceId, "Serviço");
        await own(professionals, input.professionalId, "Barbeiro");
        await db.insert(waitlist).values({ id: uuid(), shopId: shop.id, clientId: input.clientId, serviceId: input.serviceId, professionalId: input.professionalId,
          day: input.day, fromTime: input.from, toTime: input.to, status: "ativo", createdAt: nowIso });
        break;
      case "marcar_espera": {
        const [w] = await db.select().from(waitlist).where(mine(waitlist, input.entryId)).limit(1);
        if (!w || w.status !== "ativo") throw new UserError("Pedido da lista de espera não encontrado.");
        const [[service], [pro]] = await Promise.all([
          db.select().from(services).where(mine(services, w.serviceId)).limit(1),
          db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1),
        ]);
        if (!service || !pro) throw new UserError("Serviço ou barbeiro não encontrado.");
        await checkSlot(pro, Date.parse(input.startsAt), service.durationMin);
        await db.batch([
          db.insert(appointments).values({ id: uuid(), shopId: shop.id, clientId: w.clientId, serviceId: service.id, professionalId: pro.id, startsAt: input.startsAt, status: "agendado", createdAt: nowIso }),
          db.update(waitlist).set({ status: "atendido" }).where(mine(waitlist, w.id)),
        ]);
        break;
      }
      case "remover_espera":
        await db.update(waitlist).set({ status: "cancelado" }).where(mine(waitlist, input.entryId));
        break;
      case "novo_produto": {
        const pid = uuid();
        await db.batch([
          db.insert(products).values({ id: pid, shopId: shop.id, name: input.name, priceCents: input.priceCents, costCents: input.costCents, stock: input.stock, minStock: input.minStock, createdAt: nowIso }),
          db.insert(stockMoves).values({ id: uuid(), shopId: shop.id, productId: pid, kind: "entrada", qty: input.stock, costCents: input.costCents, at: nowIso }),
        ]);
        break;
      }
      case "editar_produto":
        await db.update(products).set({ name: input.name, priceCents: input.priceCents, costCents: input.costCents, minStock: input.minStock }).where(mine(products, input.productId));
        break;
      case "remover_produto":
        await db.update(products).set({ removedAt: nowIso }).where(mine(products, input.productId));
        break;
      case "entrada_estoque": {
        const [p] = await db.select().from(products).where(mine(products, input.productId)).limit(1);
        if (!p) throw new UserError("Produto não encontrado.");
        const cost = input.costCents ?? p.costCents;
        await db.batch([
          db.update(products).set({ stock: sql`${products.stock} + ${input.qty}`, costCents: cost }).where(mine(products, p.id)),
          db.insert(stockMoves).values({ id: uuid(), shopId: shop.id, productId: p.id, kind: "entrada", qty: input.qty, costCents: cost, at: nowIso }),
        ]);
        break;
      }
      case "venda_produto": {
        const [p] = await db.select().from(products).where(mine(products, input.productId)).limit(1);
        if (!p || p.removedAt) throw new UserError("Produto não encontrado.");
        if (p.stock < input.qty) throw new UserError(`Só tem ${p.stock} ${p.name} no estoque.`);
        let professionalId: string | null = viewer.role === "barbeiro" ? viewer.professionalId ?? null : null;
        let clientId = input.clientId ?? null;
        await own(clients, clientId, "Cliente");
        if (input.appointmentId) {
          const a = await loadAppt(input.appointmentId);
          professionalId = a.professionalId; clientId = a.clientId;
        }
        await db.batch([
          db.update(products).set({ stock: sql`${products.stock} - ${input.qty}` }).where(mine(products, p.id)),
          db.insert(stockMoves).values({ id: uuid(), shopId: shop.id, productId: p.id, kind: "venda", qty: input.qty, unitCents: p.priceCents, costCents: p.costCents,
            clientId, appointmentId: input.appointmentId ?? null, professionalId, paymentMethod: input.paymentMethod, at: nowIso }),
        ]);
        break;
      }
      case "salvar_cobranca":
        await db.update(crmSettings).set({ billingEnabled: input.billingEnabled, billingDaysBefore: input.billingDaysBefore }).where(eq(crmSettings.shopId, shop.id));
        break;
      case "gerar_cobranca": {
        const [x] = await db.select().from(subscriptions).where(mine(subscriptions, input.subscriptionId)).limit(1);
        if (!x || x.status === "cancelado") throw new UserError("Assinatura não encontrada.");
        const [[p], [client], settings] = await Promise.all([
          db.select().from(plans).where(mine(plans, x.planId)).limit(1),
          db.select().from(clients).where(mine(clients, x.clientId)).limit(1),
          getSettings(db, shop.id),
        ]);
        const chargeId = uuid();
        const description = `${p.name} · vence ${x.renewsAt.slice(0, 10).split("-").reverse().join("/")}`;
        if (x.payMode === "cartao") throw new UserError("Essa assinatura é no cartão: o Asaas cobra sozinho.");
        if (settings.billingProvider === "simulado" || settings.billingProvider === "balcao") {
          // Pago no balcão: cobrança em aberto + lembrete pelo WhatsApp.
          await db.insert(charges).values({ id: chargeId, shopId: shop.id, clientId: client.id, subscriptionId: x.id, amountCents: p.priceCents, description, status: "pendente",
            dueAt: x.renewsAt, provider: "balcao", createdAt: nowIso });
          if (canContact(client)) await sendManual(db, shop.id, client.id, counterReminder(client.name.split(" ")[0], p.name, p.priceCents, x.renewsAt, shop.name));
          break;
        }
        const created = await createCharge(settings.billingProvider as ProviderName, { id: chargeId, amountCents: p.priceCents, description, dueAt: x.renewsAt, customer: { name: client.name, phone: client.phone, email: client.email } });
        await db.insert(charges).values({ id: chargeId, shopId: shop.id, clientId: client.id, subscriptionId: x.id, amountCents: p.priceCents, description, status: "pendente",
          dueAt: x.renewsAt, provider: settings.billingProvider, providerId: created.providerId, pixCode: created.pixCode, payUrl: created.payUrl, createdAt: nowIso });
        break;
      }
      case "simular_pagamento": {
        const [c] = await db.select().from(charges).where(mine(charges, input.chargeId)).limit(1);
        if (!c || c.status !== "pendente") throw new UserError("Cobrança não está pendente.");
        if (c.provider !== "simulado") throw new UserError("Essa cobrança é de verdade: ela é baixada quando o gateway confirmar o pagamento.");
        await markPaid(c);
        break;
      }
      case "whatsapp_salvar": {
        const current = await getConnection(db, shop.id);
        const webhookSecret = current?.webhookSecret ?? (uuid() + uuid()).replace(/-/g, "");
        const values = { provider: "zapi", instanceId: input.instanceId, token: input.token, clientToken: input.clientToken, status: "aguardando", lastError: null, updatedAt: nowIso };
        if (current) await db.update(whatsappConnections).set(values).where(eq(whatsappConnections.shopId, shop.id));
        else await db.insert(whatsappConnections).values({ shopId: shop.id, webhookSecret, ...values });
        // Diz à Z-API para onde mandar as mensagens que chegarem.
        try {
          await setReceivedWebhook({ instanceId: input.instanceId, token: input.token, clientToken: input.clientToken }, `${new URL(req.url).origin}/api/whatsapp/webhook?s=${webhookSecret}`);
        } catch (e) {
          throw new UserError(`Os dados foram salvos, mas não deu para ativar: ${e instanceof Error ? e.message : "erro"} Confira o ID da instância e os tokens.`);
        }
        await refreshStatus(db, shop.id);
        break;
      }
      case "whatsapp_conectar":
        try {
          await connectEvolution(db, shop.id, new URL(req.url).origin);
        } catch (e) {
          throw new UserError(e instanceof Error ? e.message : "Não foi possível falar com o servidor de WhatsApp.");
        }
        await refreshStatus(db, shop.id);
        break;
      case "tema_salvar": {
        // null volta para o verde Barbermark.
        const color = input.color === null ? null : normalizeHex(input.color);
        if (input.color !== null && !color) throw new UserError("Cor inválida.");
        await db.update(barbershops).set({ themeColor: color === DEFAULT_COLOR ? null : color }).where(eq(barbershops.id, shop.id));
        break;
      }
      case "whatsapp_status":
        await refreshStatus(db, shop.id);
        break;
      case "whatsapp_reenviar":
        await db.update(crmMessages).set({ status: "pendente", deliveryError: null }).where(and(eq(crmMessages.shopId, shop.id), eq(crmMessages.status, "erro")));
        await dispatchPending(db, shop.id);
        break;
      case "whatsapp_desconectar": {
        const conn = await getConnection(db, shop.id);
        if (conn) {
          try { await waDisconnect(conn); } catch { /* já estava desconectado */ }
          await db.update(whatsappConnections).set({ status: "desconectado", updatedAt: nowIso }).where(eq(whatsappConnections.shopId, shop.id));
        }
        break;
      }
      case "whatsapp_teste": {
        const conn = await getConnection(db, shop.id);
        if (conn?.status !== "conectado") throw new UserError("Conecte o WhatsApp antes de testar.");
        try {
          await waSendText(conn, input.phone, `✅ Teste do Barbermark: o WhatsApp da ${shop.name} está conectado.`);
        } catch (e) {
          throw new UserError(e instanceof Error ? e.message : "Não foi possível enviar o teste.");
        }
        break;
      }
      case "cancelar_cobranca":
        await db.update(charges).set({ status: "cancelado" }).where(mine(charges, input.chargeId));
        break;
    }
    return Response.json(await state(id, raw._como, raw._comoId));
  } catch (error) {
    return failure(error);
  }
}
