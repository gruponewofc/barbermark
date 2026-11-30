import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  instagram: text("instagram").notNull(),
  revenue: text("revenue").notNull(),
  open: text("barbershop_open").notNull(),
  registration: text("has_cnpj_mei").notNull(),
  createdAt: text("created_at").notNull(),
});

// ---------------------------------------------------------------------------
// Operação da barbearia e CRM. Todo registro pertence a uma barbearia (shop_id)
// e toda consulta da API filtra por ela.
// Datas e horários em ISO 8601 (UTC).
// ---------------------------------------------------------------------------

export const barbershops = sqliteTable("barbershops", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().unique(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("America/Sao_Paulo"),
  createdAt: text("created_at").notNull(),
});

export const clients = sqliteTable("clients", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  // AAAA-MM-DD; o ano pode ser 0000 quando o cliente não informa.
  birthday: text("birthday"),
  // Autorização para receber mensagens (LGPD). Sem ela, o CRM não envia nada.
  consent: integer("consent", { mode: "boolean" }).notNull().default(false),
  optedOutAt: text("opted_out_at"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("clients_shop_idx").on(t.shopId)]);

export const services = sqliteTable("services", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  durationMin: integer("duration_min").notNull(),
  // Preço sugerido. 0 = a combinar (quem atende define o valor).
  priceCents: integer("price_cents").notNull(),
  // Serviço que deixou de ser oferecido: some das marcações, o histórico fica.
  removedAt: text("removed_at"),
}, (t) => [index("services_shop_idx").on(t.shopId)]);

export const professionals = sqliteTable("professionals", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  // Saiu da equipe: some da agenda e das marcações, o histórico fica.
  removedAt: text("removed_at"),
}, (t) => [index("professionals_shop_idx").on(t.shopId)]);

export const appointments = sqliteTable("appointments", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  serviceId: text("service_id").notNull().references(() => services.id),
  professionalId: text("professional_id").notNull().references(() => professionals.id),
  startsAt: text("starts_at").notNull(),
  // agendado | confirmado | concluido | cancelado | faltou
  status: text("status").notNull().default("agendado"),
  // Valor combinado/cobrado, definido por quem atende. Vazio = usa o preço sugerido do serviço.
  priceCents: integer("price_cents"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("appointments_shop_start_idx").on(t.shopId, t.startsAt)]);

export const crmSettings = sqliteTable("crm_settings", {
  shopId: text("shop_id").primaryKey().references(() => barbershops.id),
  reminderEnabled: integer("reminder_enabled", { mode: "boolean" }).notNull().default(true),
  reminderMinutes: integer("reminder_minutes").notNull().default(30),
  reminderTemplate: text("reminder_template").notNull(),
  returnEnabled: integer("return_enabled", { mode: "boolean" }).notNull().default(true),
  returnGraceDays: integer("return_grace_days").notNull().default(2),
  returnMinVisits: integer("return_min_visits").notNull().default(2),
  returnTemplate: text("return_template").notNull(),
  birthdayEnabled: integer("birthday_enabled", { mode: "boolean" }).notNull().default(true),
  birthdayDiscount: text("birthday_discount").notNull().default("10%"),
  birthdayTemplate: text("birthday_template").notNull(),
});

export const campaigns = sqliteTable("campaigns", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  message: text("message").notNull(),
  // todos | inativos | frequentes | aniversariantes_mes
  segment: text("segment").notNull(),
  sentAt: text("sent_at"),
  recipients: integer("recipients").notNull().default(0),
  createdAt: text("created_at").notNull(),
}, (t) => [index("campaigns_shop_idx").on(t.shopId)]);

export const crmMessages = sqliteTable("crm_messages", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  // lembrete | retorno | aniversario | campanha | manual
  kind: text("kind").notNull(),
  // Garante no banco que a mesma mensagem nunca sai duas vezes.
  dedupeKey: text("dedupe_key").notNull(),
  appointmentId: text("appointment_id"),
  campaignId: text("campaign_id"),
  body: text("body").notNull(),
  // simulado enquanto não houver provedor real (WhatsApp etc.)
  channel: text("channel").notNull().default("simulado"),
  status: text("status").notNull().default("enviada"),
  sentAt: text("sent_at").notNull(),
  // confirmar | cancelar | parar | texto
  reply: text("reply"),
  // Texto que o cliente respondeu (quando houver).
  replyText: text("reply_text"),
  // Anexo da mensagem (JSON): foto, vídeo, áudio, documento ou localização.
  attachment: text("attachment"),
  repliedAt: text("replied_at"),
}, (t) => [
  uniqueIndex("crm_messages_dedupe_idx").on(t.shopId, t.dedupeKey),
  index("crm_messages_shop_sent_idx").on(t.shopId, t.sentAt),
]);
