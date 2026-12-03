// Motor de regras do CRM Barbermark.
//
// Funções puras: recebem os dados da barbearia e o horário atual e devolvem
// as mensagens que devem sair agora. Não acessam banco nem rede, por isso
// são testadas isoladamente (tests/crm-engine.test.mts).
//
// Cada mensagem tem uma `dedupeKey`. O banco tem índice único por
// (barbearia, dedupeKey), então rodar o motor várias vezes, ou em paralelo,
// nunca gera envio repetido.

export type AppointmentStatus = "agendado" | "confirmado" | "concluido" | "cancelado" | "faltou";
export type MessageKind = "lembrete" | "retorno" | "aniversario" | "campanha" | "manual" | "automacao" | "cliente" | "espera" | "cobranca";
export type Segment = "todos" | "inativos" | "frequentes" | "aniversariantes_mes" | "assinantes" | "sem_plano";

export type Shop = { id: string; name: string; timezone: string };

export type Settings = {
  reminderEnabled: boolean;
  reminderMinutes: number;
  reminderTemplate: string;
  returnEnabled: boolean;
  returnGraceDays: number;
  returnMinVisits: number;
  returnTemplate: string;
  birthdayEnabled: boolean;
  birthdayDiscount: string;
  birthdayTemplate: string;
};

export type Client = {
  id: string;
  name: string;
  phone: string;
  birthday: string | null; // AAAA-MM-DD (ano 0000 = não informado)
  consent: boolean;
  optedOutAt: string | null;
};

export type Appointment = {
  id: string;
  clientId: string;
  startsAt: string; // ISO UTC
  status: AppointmentStatus;
  serviceName: string;
  professionalName: string;
  serviceId?: string;
  professionalId?: string;
  durationMin?: number;
};

const ACTIVE = new Set<AppointmentStatus>(["agendado", "confirmado"]);
const endOf = (a: Appointment) => Date.parse(a.startsAt) + (a.durationMin ?? 0) * MINUTE;
/**
 * Serviços marcados em sequência (ex.: corte às 10h e sobrancelha às 10h40, mesmo barbeiro)
 * formam um atendimento só: o lembrete sai uma vez, no primeiro, citando todos.
 */
export function visitChain(a: Appointment, all: Appointment[]) {
  const linked = (x: Appointment, y: Appointment) => x.id !== y.id && x.clientId === y.clientId && ACTIVE.has(x.status)
    && x.professionalId === y.professionalId && x.durationMin != null && endOf(x) === Date.parse(y.startsAt);
  if (all.some((b) => linked(b, a))) return null; // é continuação de outro
  const chain = [a];
  for (let next = all.find((b) => linked(chain[chain.length - 1], b)); next && chain.length < 6; next = all.find((b) => linked(chain[chain.length - 1], b))) chain.push(next);
  return chain;
}

export type PlannedMessage = {
  kind: MessageKind;
  clientId: string;
  dedupeKey: string;
  body: string;
  appointmentId?: string;
  campaignId?: string;
  ruleId?: string;
};

export const DEFAULT_TEMPLATES = {
  reminder: "Oi, {nome}! Seu horário na {barbearia} é daqui a pouco, às {horario} ({servico} com {profissional}). Podemos confirmar? Responda SIM para confirmar ou NÃO para cancelar.",
  return: "Oi, {nome}! Já faz um tempinho desde o seu último corte na {barbearia}. Que tal marcar o próximo? Dá uma olhada nos horários disponíveis.",
  birthday: "Parabéns, {nome}! 🎉 A {barbearia} te deu {desconto} de desconto no próximo corte. Bora reservar?",
};

/** Depois desse prazo além da data esperada, o convite de retorno não sai mais
 *  (evita disparar para clientes antigos de uma vez ao ligar a automação). */
export const RETURN_WINDOW_DAYS = 15;
/** Aniversário só é enviado a partir deste horário local. */
export const BIRTHDAY_HOUR = 9;
/** Sem visita há mais que isso = cliente inativo (segmento de campanha). */
export const INACTIVE_DAYS = 30;

const DAY = 86_400_000;
const MINUTE = 60_000;

export function canContact(client: Client): boolean {
  return client.consent && !client.optedOutAt && client.phone.replace(/\D/g, "").length >= 10;
}

/** Data e hora locais da barbearia. */
export function localParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { year: Number(get("year")), month: get("month"), day: get("day"), hour: Number(get("hour")), minute: get("minute") };
}

export function render(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name;
}

function isLeap(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** O cliente faz aniversário hoje (no fuso da barbearia)? 29/02 conta em 28/02 nos anos não bissextos. */
export function isBirthdayToday(birthday: string | null, now: Date, timezone: string): boolean {
  const m = birthday?.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const today = localParts(now, timezone);
  const month = m[1];
  let day = m[2];
  if (month === "02" && day === "29" && !isLeap(today.year)) day = "28";
  return month === today.month && day === today.day;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Visitas concluídas do cliente, em ordem. */
function visitsOf(clientId: string, appointments: Appointment[], now: Date) {
  return appointments
    .filter((a) => a.clientId === clientId && a.status === "concluido" && Date.parse(a.startsAt) <= now.getTime())
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/**
 * Intervalo habitual de retorno do cliente, em dias (mediana entre visitas).
 * Retorna null se o cliente ainda não tem visitas suficientes para estimar.
 */
export function typicalIntervalDays(visits: Appointment[], minVisits: number): number | null {
  if (visits.length < Math.max(2, minVisits)) return null;
  const gaps: number[] = [];
  for (let i = 1; i < visits.length; i++) {
    const days = (Date.parse(visits[i].startsAt) - Date.parse(visits[i - 1].startsAt)) / DAY;
    if (days >= 1) gaps.push(days);
  }
  return gaps.length ? Math.round(median(gaps)) : null;
}

export type ReturnInfo = { lastVisit: Appointment; intervalDays: number; dueAt: Date } | null;

export function returnInfo(client: Client, appointments: Appointment[], settings: Settings, now: Date): ReturnInfo {
  const visits = visitsOf(client.id, appointments, now);
  const intervalDays = typicalIntervalDays(visits, settings.returnMinVisits);
  if (intervalDays === null) return null;
  const lastVisit = visits[visits.length - 1];
  const dueAt = new Date(Date.parse(lastVisit.startsAt) + (intervalDays + settings.returnGraceDays) * DAY);
  return { lastVisit, intervalDays, dueAt };
}

function hasUpcoming(clientId: string, appointments: Appointment[], now: Date) {
  return appointments.some((a) =>
    a.clientId === clientId && (a.status === "agendado" || a.status === "confirmado") && Date.parse(a.startsAt) > now.getTime());
}

export type PlanInput = {
  shop: Shop;
  settings: Settings;
  clients: Client[];
  appointments: Appointment[];
  /** dedupeKeys já gravadas para esta barbearia. */
  sentKeys: Set<string>;
  now: Date;
};

/** Mensagens automáticas (lembrete, retorno, aniversário) que devem sair agora. */
export function planAutomations({ shop, settings, clients, appointments, sentKeys, now }: PlanInput): PlannedMessage[] {
  const out: PlannedMessage[] = [];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const push = (m: PlannedMessage) => {
    if (!sentKeys.has(m.dedupeKey)) out.push(m);
  };

  // 1. Lembrete X minutos antes, pedindo confirmação.
  if (settings.reminderEnabled) {
    for (const a of appointments) {
      if (a.status !== "agendado") continue;
      const chain = visitChain(a, appointments);
      if (!chain) continue;
      const until = Date.parse(a.startsAt) - now.getTime();
      if (until <= 0 || until > settings.reminderMinutes * MINUTE) continue;
      const client = byId.get(a.clientId);
      if (!client || !canContact(client)) continue;
      const local = localParts(new Date(a.startsAt), shop.timezone);
      push({
        kind: "lembrete",
        clientId: client.id,
        appointmentId: a.id,
        dedupeKey: `lembrete:${a.id}`,
        body: render(settings.reminderTemplate, {
          nome: firstName(client.name), barbearia: shop.name, horario: `${local.hour.toString().padStart(2, "0")}:${local.minute}`,
          servico: chain.map((x) => x.serviceName).join(" + "), profissional: a.professionalName,
        }),
      });
    }
  }

  // 2. Convite para voltar: passou do intervalo habitual + carência e não tem horário marcado.
  if (settings.returnEnabled) {
    for (const client of clients) {
      if (!canContact(client)) continue;
      const info = returnInfo(client, appointments, settings, now);
      if (!info) continue;
      const late = now.getTime() - info.dueAt.getTime();
      if (late < 0 || late > RETURN_WINDOW_DAYS * DAY) continue;
      if (hasUpcoming(client.id, appointments, now)) continue;
      push({
        kind: "retorno",
        clientId: client.id,
        dedupeKey: `retorno:${client.id}:${info.lastVisit.id}`,
        body: render(settings.returnTemplate, { nome: firstName(client.name), barbearia: shop.name }),
      });
    }
  }

  // 3. Aniversário, a partir das 9h locais.
  if (settings.birthdayEnabled) {
    const local = localParts(now, shop.timezone);
    if (local.hour >= BIRTHDAY_HOUR) {
      for (const client of clients) {
        if (!canContact(client) || !isBirthdayToday(client.birthday, now, shop.timezone)) continue;
        push({
          kind: "aniversario",
          clientId: client.id,
          dedupeKey: `aniversario:${client.id}:${local.year}`,
          body: render(settings.birthdayTemplate, {
            nome: firstName(client.name), barbearia: shop.name, desconto: settings.birthdayDiscount,
          }),
        });
      }
    }
  }

  return out;
}

/** Clientes de um segmento de campanha. */
export function segmentClients(segment: Segment, clients: Client[], appointments: Appointment[], now: Date, timezone: string, subscriberIds: Set<string> = new Set()): Client[] {
  return clients.filter((client) => {
    if (segment === "todos") return true;
    if (segment === "assinantes") return subscriberIds.has(client.id);
    if (segment === "sem_plano") return !subscriberIds.has(client.id);
    const visits = visitsOf(client.id, appointments, now);
    const last = visits[visits.length - 1];
    if (segment === "inativos") {
      return !!last && now.getTime() - Date.parse(last.startsAt) > INACTIVE_DAYS * DAY && !hasUpcoming(client.id, appointments, now);
    }
    if (segment === "frequentes") {
      return visits.filter((v) => now.getTime() - Date.parse(v.startsAt) <= 90 * DAY).length >= 3;
    }
    if (segment === "aniversariantes_mes") {
      return client.birthday?.slice(5, 7) === localParts(now, timezone).month;
    }
    return false;
  });
}

/** Mensagens de uma campanha. Só para quem autorizou contato. */
export function planCampaign(
  campaign: { id: string; message: string; segment: Segment },
  input: Omit<PlanInput, "settings"> & { subscriberIds?: Set<string> },
): PlannedMessage[] {
  return segmentClients(campaign.segment, input.clients, input.appointments, input.now, input.shop.timezone, input.subscriberIds)
    .filter(canContact)
    .map((client) => ({
      kind: "campanha" as const,
      clientId: client.id,
      campaignId: campaign.id,
      dedupeKey: `campanha:${campaign.id}:${client.id}`,
      body: render(campaign.message, { nome: firstName(client.name), barbearia: input.shop.name }),
    }))
    .filter((m) => !input.sentKeys.has(m.dedupeKey));
}

// ---------------------------------------------------------------------------
// Automações criadas pela barbearia
// ---------------------------------------------------------------------------

export type RuleTrigger =
  | "apos_atendimento"   // X dias depois de um atendimento concluído
  | "antes_horario"      // X horas antes do horário marcado
  | "sem_visita"         // X dias sem vir (e sem horário marcado)
  | "faltou"             // X horas depois de faltar
  | "primeira_visita"    // X dias depois da primeira visita
  | "antes_aniversario"  // X dias antes do aniversário
  | "plano_vencendo";    // X dias antes da renovação do plano

export type Rule = {
  id: string;
  name: string;
  trigger: RuleTrigger;
  offset: number;
  serviceId?: string | null;
  professionalId?: string | null;
  message: string;
  enabled: boolean;
  /** Quando a regra foi criada. Ela só vale para o que acontecer daqui para frente. */
  createdAt?: string;
};

export type Subscription = { id: string; clientId: string; planName: string; renewsAt: string; status: string };

/** Como cada gatilho mede o tempo e por quanto tempo depois ainda vale enviar. */
export const TRIGGERS: Record<RuleTrigger, { label: string; unit: "dias" | "horas"; window: number; usesAppointment: boolean }> = {
  apos_atendimento: { label: "dias depois de um atendimento", unit: "dias", window: 2 * DAY, usesAppointment: true },
  antes_horario: { label: "horas antes do horário marcado", unit: "horas", window: 0, usesAppointment: true },
  sem_visita: { label: "dias sem vir à barbearia", unit: "dias", window: 2 * DAY, usesAppointment: false },
  faltou: { label: "horas depois de o cliente faltar", unit: "horas", window: DAY, usesAppointment: true },
  primeira_visita: { label: "dias depois da primeira visita", unit: "dias", window: 2 * DAY, usesAppointment: false },
  antes_aniversario: { label: "dias antes do aniversário", unit: "dias", window: 0, usesAppointment: false },
  plano_vencendo: { label: "dias antes de o plano renovar", unit: "dias", window: 0, usesAppointment: false },
};

function dateLabel(iso: string, timezone: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: timezone, day: "2-digit", month: "2-digit" });
}

/** Mensagens das automações criadas pela barbearia que devem sair agora. */
export function planRules(input: {
  shop: Shop; rules: Rule[]; clients: Client[]; appointments: Appointment[];
  subscriptions?: Subscription[]; sentKeys: Set<string>; now: Date;
}): PlannedMessage[] {
  const { shop, rules, clients, appointments, sentKeys, now } = input;
  const t = now.getTime();
  const out: PlannedMessage[] = [];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const H = 3_600_000;

  for (const rule of rules) {
    if (!rule.enabled || !(rule.offset >= 0)) continue;
    const meta = TRIGGERS[rule.trigger];
    if (!meta) continue;
    // Uma regra nova não manda mensagem sobre o que aconteceu antes de ela existir.
    const born = rule.createdAt ? Date.parse(rule.createdAt) : -Infinity;
    const step = meta.unit === "dias" ? DAY : H;
    const matches = (a: Appointment) =>
      (!rule.serviceId || a.serviceId === rule.serviceId) && (!rule.professionalId || a.professionalId === rule.professionalId);
    const send = (client: Client | undefined, key: string, extra: Record<string, string> = {}, appointmentId?: string) => {
      if (!client || !canContact(client)) return;
      const dedupeKey = `regra:${rule.id}:${key}`;
      if (sentKeys.has(dedupeKey) || out.some((m) => m.dedupeKey === dedupeKey)) return;
      out.push({
        kind: "automacao", clientId: client.id, ruleId: rule.id, dedupeKey, appointmentId,
        body: render(rule.message, { nome: firstName(client.name), barbearia: shop.name, ...extra }),
      });
    };
    const apptVars = (a: Appointment) => {
      const l = localParts(new Date(a.startsAt), shop.timezone);
      return { servico: a.serviceName, profissional: a.professionalName, data: dateLabel(a.startsAt, shop.timezone), horario: `${String(l.hour).padStart(2, "0")}:${l.minute}` };
    };

    switch (rule.trigger) {
      case "apos_atendimento":
        for (const a of appointments) {
          if (a.status !== "concluido" || !matches(a)) continue;
          if (Date.parse(a.startsAt) < born) continue;
          const due = Date.parse(a.startsAt) + rule.offset * step;
          if (t >= due && t < due + meta.window) send(byId.get(a.clientId), a.id, apptVars(a), a.id);
        }
        break;
      case "antes_horario":
        for (const a of appointments) {
          if ((a.status !== "agendado" && a.status !== "confirmado") || !matches(a)) continue;
          const start = Date.parse(a.startsAt);
          if (t >= start - rule.offset * step && t < start) send(byId.get(a.clientId), a.id, apptVars(a), a.id);
        }
        break;
      case "faltou":
        for (const a of appointments) {
          if (a.status !== "faltou" || !matches(a) || Date.parse(a.startsAt) < born) continue;
          const due = Date.parse(a.startsAt) + rule.offset * step;
          if (t >= due && t < due + meta.window) send(byId.get(a.clientId), a.id, apptVars(a), a.id);
        }
        break;
      case "sem_visita":
      case "primeira_visita":
        for (const client of clients) {
          const visits = visitsOf(client.id, appointments, now).filter(matches);
          if (!visits.length) continue;
          const ref = rule.trigger === "sem_visita" ? visits[visits.length - 1] : visits[0];
          if (rule.trigger === "primeira_visita" && Date.parse(ref.startsAt) < born) continue;
          const due = Date.parse(ref.startsAt) + rule.offset * step;
          if (t < due || t >= due + meta.window || due < born) continue;
          if (rule.trigger === "sem_visita" && hasUpcoming(client.id, appointments, now)) continue;
          send(client, `${client.id}:${ref.id}`, apptVars(ref));
        }
        break;
      case "antes_aniversario": {
        const local = localParts(now, shop.timezone);
        if (local.hour < BIRTHDAY_HOUR) break;
        const target = new Date(t + rule.offset * DAY);
        for (const client of clients) {
          if (isBirthdayToday(client.birthday, target, shop.timezone)) {
            send(client, `${client.id}:${localParts(target, shop.timezone).year}`, { data: dateLabel(target.toISOString(), shop.timezone) });
          }
        }
        break;
      }
      case "plano_vencendo":
        for (const sub of input.subscriptions ?? []) {
          if (sub.status !== "ativo") continue;
          const renews = Date.parse(sub.renewsAt);
          if (t >= renews - rule.offset * DAY && t < renews) {
            send(byId.get(sub.clientId), `${sub.id}:${sub.renewsAt.slice(0, 10)}`, { plano: sub.planName, data: dateLabel(sub.renewsAt, shop.timezone) });
          }
        }
        break;
    }
  }
  return out;
}
