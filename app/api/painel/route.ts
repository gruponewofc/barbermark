// API do painel da barbearia. Exige login (cabeçalhos de usuário da hospedagem)
// e só lê ou altera dados da barbearia do próprio usuário.
import { and, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../../db";
import { appointments, clients, crmSettings, professionals, services } from "../../../db/schema";
import {
  applyReply, createShop, resetWithDemo, sendManual, getShopForUser, hasConflict, loadDashboard, runAutomations, seedDemo, sendCampaign, uuid,
} from "../../../lib/crm/store";

const text = (max: number) => z.string().trim().min(1).max(max);
const phone = z.string().trim().max(30).transform((s) => s.replace(/\D/g, "")).refine((s) => /^\d{10,13}$/.test(s), "Telefone inválido");
const birthday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().or(z.literal("").transform(() => null));

const actions = z.discriminatedUnion("action", [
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
  z.object({ action: z.literal("novo_cliente"), name: text(120), phone, birthday, consent: z.boolean() }),
  z.object({ action: z.literal("autorizacao_cliente"), clientId: z.string().uuid(), consent: z.boolean() }),
  z.object({ action: z.literal("novo_servico"), name: text(80), durationMin: z.number().int().min(5).max(480), priceCents: z.number().int().min(0).max(10_000_000) }),
  z.object({ action: z.literal("novo_profissional"), name: text(80) }),
  z.object({ action: z.enum(["remover_profissional", "reativar_profissional"]), professionalId: z.string().uuid() }),
  z.object({ action: z.enum(["remover_servico", "reativar_servico"]), serviceId: z.string().uuid() }),
  z.object({
    action: z.literal("novo_agendamento"), clientId: z.string().uuid(), serviceId: z.string().uuid(),
    professionalId: z.string().uuid(), startsAt: z.string().datetime(),
    priceCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  }),
  z.object({
    action: z.literal("status_agendamento"), appointmentId: z.string().uuid(),
    status: z.enum(["agendado", "confirmado", "concluido", "cancelado", "faltou"]),
    priceCents: z.number().int().min(0).max(10_000_000).optional(),
  }),
  z.object({ action: z.literal("valor_agendamento"), appointmentId: z.string().uuid(), priceCents: z.number().int().min(0).max(10_000_000) }),
  z.object({
    action: z.literal("nova_campanha"), name: text(80), message: text(600),
    segment: z.enum(["todos", "inativos", "frequentes", "aniversariantes_mes"]),
  }),
  z.object({ action: z.literal("responder"), messageId: z.string().uuid(), reply: z.enum(["confirmar", "cancelar", "parar"]) }),
  z.object({
    action: z.literal("enviar_mensagem"), clientId: z.string().uuid(), body: z.string().trim().max(1000).default(""),
    attachment: z.discriminatedUnion("type", [
      z.object({ type: z.enum(["image", "video", "audio", "document"]), url: z.string().startsWith("/api/painel/arquivo?k=").max(600),
        name: z.string().max(200), size: z.number().int().min(0), mime: z.string().max(120), duration: z.number().min(0).max(3600).optional() }),
      z.object({ type: z.literal("location"), label: z.string().trim().min(1).max(300), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }),
    ]).optional(),
  }),
]);

class UserError extends Error {}

function userId(req: Request) {
  return req.headers.get("oai-authenticated-user-id");
}

async function state(userIdValue: string) {
  const db = getDb();
  const shop = await getShopForUser(db, userIdValue);
  if (!shop) return { shop: null };
  // Cada abertura do painel também roda o CRM, para nada ficar parado
  // enquanto não houver um agendador externo chamando /api/crm/run.
  await runAutomations(db, shop);
  return loadDashboard(db, shop);
}

function failure(error: unknown) {
  if (error instanceof UserError) return Response.json({ error: error.message }, { status: 400 });
  const message = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}` : "";
  if (message.includes("no such table")) {
    return Response.json({ error: "O banco ainda não tem as tabelas do painel. Publique o site para aplicar as migrations." }, { status: 503 });
  }
  console.error("Falha no painel Barbermark", error);
  return Response.json({ error: "Algo deu errado. Tente novamente." }, { status: 500 });
}

export async function GET(req: Request) {
  const user = userId(req);
  if (!user) return Response.json({ error: "Faça login para acessar o painel." }, { status: 401 });
  try {
    return Response.json(await state(user));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  const user = userId(req);
  if (!user) return Response.json({ error: "Faça login para acessar o painel." }, { status: 401 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const body = await req.text();
  if (body.length > 8192) return Response.json({ error: "Dados muito longos." }, { status: 413 });
  let parsed;
  try {
    parsed = actions.safeParse(JSON.parse(body));
  } catch {
    return Response.json({ error: "Dados inválidos." }, { status: 400 });
  }
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return Response.json({ error: `Confira os campos${issue?.path.length ? ` (${issue.path.join(".")})` : ""}.` }, { status: 400 });
  }
  const input = parsed.data;

  try {
    const db = getDb();
    if (input.action === "criar_barbearia") {
      await createShop(db, user, input.name);
      return Response.json(await state(user));
    }
    const shop = await getShopForUser(db, user);
    if (!shop) throw new UserError("Cadastre sua barbearia primeiro.");
    const mine = <T extends { shopId: unknown; id: unknown }>(table: T, id: string) =>
      and(eq(table.shopId as never, shop.id), eq(table.id as never, id));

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
          consent: input.consent, createdAt: new Date().toISOString(),
        });
        break;
      case "autorizacao_cliente":
        await db.update(clients).set({ consent: input.consent, ...(input.consent ? { optedOutAt: null } : {}) })
          .where(mine(clients, input.clientId));
        break;
      case "novo_servico":
        await db.insert(services).values({ id: uuid(), shopId: shop.id, name: input.name, durationMin: input.durationMin, priceCents: input.priceCents });
        break;
      case "novo_profissional":
        await db.insert(professionals).values({ id: uuid(), shopId: shop.id, name: input.name });
        break;
      case "novo_agendamento": {
        const [[client], [service], [professional]] = await Promise.all([
          db.select().from(clients).where(mine(clients, input.clientId)).limit(1),
          db.select().from(services).where(mine(services, input.serviceId)).limit(1),
          db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1),
        ]);
        if (!client || !service || !professional) throw new UserError("Cliente, serviço ou profissional não encontrado.");
        if (professional.removedAt) throw new UserError(`${professional.name} não faz mais parte da equipe.`);
        if (service.removedAt) throw new UserError(`${service.name} não é mais oferecido.`);
        const startsAt = new Date(input.startsAt);
        if (await hasConflict(db, shop.id, professional.id, startsAt, service.durationMin)) {
          throw new UserError(`${professional.name} já tem um atendimento nesse horário.`);
        }
        await db.insert(appointments).values({
          id: uuid(), shopId: shop.id, clientId: client.id, serviceId: service.id, professionalId: professional.id,
          startsAt: startsAt.toISOString(), status: "agendado", priceCents: input.priceCents ?? null, createdAt: new Date().toISOString(),
        });
        break;
      }
      case "remover_profissional": {
        const [pro] = await db.select().from(professionals).where(mine(professionals, input.professionalId)).limit(1);
        if (!pro) throw new UserError("Barbeiro não encontrado.");
        const now = new Date().toISOString();
        const future = await db.select({ id: appointments.id }).from(appointments).where(and(
          eq(appointments.shopId, shop.id), eq(appointments.professionalId, pro.id),
          inArray(appointments.status, ["agendado", "confirmado"]), gt(appointments.startsAt, now)));
        if (future.length) {
          throw new UserError(`${pro.name} ainda tem ${future.length} horário${future.length > 1 ? "s" : ""} marcado${future.length > 1 ? "s" : ""}. Passe para outro barbeiro ou cancele antes de remover.`);
        }
        await db.update(professionals).set({ removedAt: now }).where(mine(professionals, pro.id));
        break;
      }
      case "reativar_profissional":
        await db.update(professionals).set({ removedAt: null }).where(mine(professionals, input.professionalId));
        break;
      case "remover_servico":
        await db.update(services).set({ removedAt: new Date().toISOString() }).where(mine(services, input.serviceId));
        break;
      case "reativar_servico":
        await db.update(services).set({ removedAt: null }).where(mine(services, input.serviceId));
        break;
      case "status_agendamento":
        await db.update(appointments).set({ status: input.status, ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}) })
          .where(mine(appointments, input.appointmentId));
        break;
      case "valor_agendamento":
        await db.update(appointments).set({ priceCents: input.priceCents }).where(mine(appointments, input.appointmentId));
        break;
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
      case "responder":
        if (!(await applyReply(db, shop.id, input.messageId, input.reply))) throw new UserError("Mensagem não encontrada.");
        break;
    }
    return Response.json(await state(user));
  } catch (error) {
    return failure(error);
  }
}
