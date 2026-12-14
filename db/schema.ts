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
  // Endereço do app dos clientes: barbermark.com.br/b/<slug>
  slug: text("slug").unique(),
  timezone: text("timezone").notNull().default("America/Sao_Paulo"),
  // Bloqueada pela Barbermark (ex.: mensalidade atrasada): ninguém entra no painel.
  blockedAt: text("blocked_at"),
  // Cor da barbearia (#rrggbb) no painel, no login e no app do cliente. Vazio = verde Barbermark.
  themeColor: text("theme_color"),
  createdAt: text("created_at").notNull(),
});
// Barbearia criada pela Barbermark ainda sem dono: owner_user_id fica "pendente:<id>"
// até o dono abrir o link e criar a senha.
export const PENDING_OWNER = "pendente:";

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
  // E-mail de login do cliente na área do cliente (opcional).
  email: text("email"),
  // CPF: o gateway exige para cobrar no cartão.
  cpf: text("cpf"),
  // Id do cliente no gateway (Asaas), criado na primeira assinatura no cartão.
  gatewayCustomerId: text("gateway_customer_id"),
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
  // Comissão do barbeiro sobre o valor cobrado, em %.
  commissionPct: integer("commission_pct").notNull().default(40),
  // E-mail de login do barbeiro na área do barbeiro (opcional).
  email: text("email"),
  // Conta de login do barbeiro (preenchida quando ele aceita o convite).
  userId: text("user_id"),
  // Expediente por dia da semana (JSON {"1":["09:00","19:00"], "0":null, ...}). Vazio = padrão.
  workHours: text("work_hours"),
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
  // pix | dinheiro | credito | debito | plano
  paymentMethod: text("payment_method"),
  // Assinatura usada neste atendimento (quando entra no plano do cliente).
  subscriptionId: text("subscription_id"),
  // Foto de referência que o cliente mandou ao marcar (JSON do anexo).
  referencePhoto: text("reference_photo"),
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
  // Cobrança automática dos planos.
  billingEnabled: integer("billing_enabled", { mode: "boolean" }).notNull().default(true),
  billingDaysBefore: integer("billing_days_before").notNull().default(3),
  // simulado | asaas | mercadopago
  billingProvider: text("billing_provider").notNull().default("simulado"),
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
  // Automação criada pela barbearia que gerou a mensagem.
  ruleId: text("rule_id"),
  // Id da mensagem no WhatsApp e erro de envio, quando houver.
  providerMessageId: text("provider_message_id"),
  deliveryError: text("delivery_error"),
  repliedAt: text("replied_at"),
}, (t) => [
  uniqueIndex("crm_messages_dedupe_idx").on(t.shopId, t.dedupeKey),
  index("crm_messages_shop_sent_idx").on(t.shopId, t.sentAt),
]);

// Automações criadas pela barbearia (além das 3 fixas).
export const crmRules = sqliteTable("crm_rules", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  // apos_atendimento | antes_horario | sem_visita | faltou | primeira_visita | antes_aniversario | plano_vencendo
  trigger: text("trigger").notNull(),
  offset: integer("offset").notNull(),
  serviceId: text("service_id"),
  professionalId: text("professional_id"),
  message: text("message").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
}, (t) => [index("crm_rules_shop_idx").on(t.shopId)]);

// Planos de assinatura (clube) que a barbearia oferece.
export const plans = sqliteTable("plans", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  description: text("description"),
  priceCents: integer("price_cents").notNull(),
  // JSON com os ids dos serviços incluídos.
  serviceIds: text("service_ids").notNull(),
  // Usos por mês; vazio = ilimitado.
  quantity: integer("quantity"),
  // JSON { serviceId: usos por mês | null (ilimitado) }: quantidade de cada serviço.
  limits: text("limits"),
  // JSON com benefícios que o dono escreve livremente (ex.: "1 cerveja por visita").
  perks: text("perks"),
  // Desconto nos serviços fora do plano, em %.
  discountPct: integer("discount_pct").notNull().default(0),
  removedAt: text("removed_at"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("plans_shop_idx").on(t.shopId)]);

export const subscriptions = sqliteTable("subscriptions", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  planId: text("plan_id").notNull().references(() => plans.id),
  startedAt: text("started_at").notNull(),
  // Próxima cobrança. Passou dela sem pagar = atrasado.
  renewsAt: text("renews_at").notNull(),
  lastPaidAt: text("last_paid_at"),
  // ativo | cancelado
  status: text("status").notNull().default("ativo"),
  // Como o cliente paga: "balcao" (Pix, dinheiro ou maquininha na barbearia) ou "cartao" (cobrança automática no cartão).
  payMode: text("pay_mode").notNull().default("balcao"),
  // Assinatura no gateway e link da fatura em aberto (onde o cliente coloca o cartão).
  gatewaySubId: text("gateway_sub_id"),
  payUrl: text("pay_url"),
}, (t) => [index("subscriptions_shop_idx").on(t.shopId)]);

// Recepção: quem entra na área da recepção (por e-mail de login).
export const members = sqliteTable("members", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("recepcao"),
  // Conta de login ligada a este acesso (preenchida quando a pessoa aceita o convite).
  userId: text("user_id"),
  createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("members_shop_email_idx").on(t.shopId, t.email)]);

// Bloqueios na agenda (almoço, compromisso) e folgas/férias (kind = folga).
export const blocks = sqliteTable("blocks", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  professionalId: text("professional_id").notNull().references(() => professionals.id),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  reason: text("reason").notNull().default(""),
  kind: text("kind").notNull().default("bloqueio"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("blocks_shop_idx").on(t.shopId, t.startsAt)]);

// Lista de espera: o cliente quer um horário num dia e numa faixa.
export const waitlist = sqliteTable("waitlist", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  serviceId: text("service_id").notNull().references(() => services.id),
  professionalId: text("professional_id"),
  day: text("day").notNull(),
  fromTime: text("from_time").notNull(),
  toTime: text("to_time").notNull(),
  // ativo | atendido | cancelado
  status: text("status").notNull().default("ativo"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("waitlist_shop_idx").on(t.shopId, t.day)]);

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  name: text("name").notNull(),
  priceCents: integer("price_cents").notNull(),
  costCents: integer("cost_cents").notNull().default(0),
  stock: integer("stock").notNull().default(0),
  minStock: integer("min_stock").notNull().default(0),
  removedAt: text("removed_at"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("products_shop_idx").on(t.shopId)]);

// Movimentos de estoque: entrada (compra), venda e ajuste.
export const stockMoves = sqliteTable("stock_moves", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  productId: text("product_id").notNull().references(() => products.id),
  // entrada | venda | ajuste
  kind: text("kind").notNull(),
  qty: integer("qty").notNull(),
  unitCents: integer("unit_cents").notNull().default(0),
  costCents: integer("cost_cents").notNull().default(0),
  clientId: text("client_id"),
  appointmentId: text("appointment_id"),
  professionalId: text("professional_id"),
  paymentMethod: text("payment_method"),
  at: text("at").notNull(),
}, (t) => [index("stock_moves_shop_idx").on(t.shopId, t.at)]);

// Cobranças geradas no gateway de pagamento.
export const charges = sqliteTable("charges", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => barbershops.id),
  clientId: text("client_id").notNull().references(() => clients.id),
  subscriptionId: text("subscription_id"),
  amountCents: integer("amount_cents").notNull(),
  description: text("description").notNull(),
  // pendente | pago | cancelado (vencido é calculado)
  status: text("status").notNull().default("pendente"),
  dueAt: text("due_at").notNull(),
  paidAt: text("paid_at"),
  provider: text("provider").notNull().default("simulado"),
  providerId: text("provider_id"),
  pixCode: text("pix_code"),
  payUrl: text("pay_url"),
  // Como foi pago: pix_balcao | dinheiro | cartao_maquininha | cartao_online
  method: text("method"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("charges_shop_idx").on(t.shopId, t.dueAt)]);

// Gateway de cartão da barbearia (Asaas). A chave fica só no servidor.
export const paymentGateways = sqliteTable("payment_gateways", {
  shopId: text("shop_id").primaryKey().references(() => barbershops.id),
  provider: text("provider").notNull().default("asaas"),
  // producao | sandbox
  env: text("env").notNull().default("producao"),
  apiKey: text("api_key").notNull(),
  // Token que o Asaas manda no cabeçalho asaas-access-token (e segredo da URL do webhook).
  webhookToken: text("webhook_token").notNull().unique(),
  webhookOk: integer("webhook_ok", { mode: "boolean" }).notNull().default(false),
  lastError: text("last_error"),
  updatedAt: text("updated_at").notNull(),
});

// Conexão do WhatsApp da barbearia (Z-API, por QR code). Uma por barbearia.
// Os tokens ficam só no servidor: nunca vão para o navegador.
export const whatsappConnections = sqliteTable("whatsapp_connections", {
  shopId: text("shop_id").primaryKey().references(() => barbershops.id),
  provider: text("provider").notNull().default("zapi"),
  instanceId: text("instance_id").notNull(),
  token: text("token").notNull(),
  clientToken: text("client_token").notNull(),
  // Segredo no endereço do webhook: só a Z-API dessa barbearia sabe.
  webhookSecret: text("webhook_secret").notNull().unique(),
  // aguardando | conectado | desconectado
  status: text("status").notNull().default("aguardando"),
  phone: text("phone"),
  lastError: text("last_error"),
  connectedAt: text("connected_at"),
  updatedAt: text("updated_at").notNull(),
});

// ---------------------------------------------------------------------------
// Login próprio do Barbermark
// Equipe (dono, recepção, barbeiro): e-mail + senha. Cliente: WhatsApp + código.
// ---------------------------------------------------------------------------
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  // PBKDF2-SHA256: "pbkdf2$<iterações>$<sal base64>$<hash base64>"
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

// Sessão de login (cookie). Guardamos só o hash do token.
export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  // equipe | cliente
  kind: text("kind").notNull(),
  userId: text("user_id"),
  shopId: text("shop_id"),
  clientId: text("client_id"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

// Código de 6 dígitos que o cliente recebe no WhatsApp para entrar.
export const loginCodes = sqliteTable("login_codes", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull(),
  phone: text("phone").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("login_codes_phone_idx").on(t.shopId, t.phone)]);

// Convite da equipe: o dono gera o link, a pessoa cria a senha.
export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(), // hash do token
  shopId: text("shop_id").notNull(),
  // recepcao | barbeiro | dono (dono: convite feito pela Barbermark)
  role: text("role").notNull(),
  // id do members (recepção), do professionals (barbeiro) ou da barbearia (dono)
  refId: text("ref_id").notNull(),
  email: text("email").notNull(),
  name: text("name"),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
});

// Limite de tentativas (senha errada, pedidos de código, formulários públicos).
// Cada linha é uma tentativa; as antigas são apagadas aos poucos.
export const rateHits = sqliteTable("rate_hits", {
  id: text("id").primaryKey(),
  bucket: text("bucket").notNull(),
  at: integer("at").notNull(),
}, (t) => [index("rate_hits_bucket_idx").on(t.bucket, t.at)]);
