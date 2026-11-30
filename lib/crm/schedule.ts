// Disponibilidade da agenda: expediente de cada barbeiro, folgas, bloqueios
// e lista de espera. Funções puras, usadas no servidor, no link de teste e na tela.
// Horários em Brasília (sem horário de verão desde 2019).

const OFFSET = "-03:00";
const MIN = 60_000;
const DAY = 86_400_000;

/** Expediente por dia da semana (0 = domingo). null = não trabalha nesse dia. */
export type WeekHours = Record<string, [string, string] | null>;
export const DEFAULT_HOURS: WeekHours = {
  "0": null, "1": ["09:00", "19:00"], "2": ["09:00", "19:00"], "3": ["09:00", "19:00"],
  "4": ["09:00", "19:00"], "5": ["09:00", "19:00"], "6": ["09:00", "17:00"],
};
export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** Bloqueio na agenda (almoço, compromisso) ou folga/férias (vários dias). */
export type Block = { id: string; professionalId: string; startsAt: string; endsAt: string; reason: string; kind: "bloqueio" | "folga" };
type Busy = { professionalId?: unknown; startsAt: string; durationMin?: unknown; status: string };

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const hhmmOf = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const at = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00${OFFSET}`);
export const dayOf = (t: number) => new Date(t - 3 * 3_600_000).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00${OFFSET}`).getUTCDay();

export function parseHours(raw: unknown): WeekHours {
  if (!raw) return DEFAULT_HOURS;
  try {
    const h = typeof raw === "string" ? JSON.parse(raw) : raw;
    return { ...DEFAULT_HOURS, ...(h as WeekHours) };
  } catch {
    return DEFAULT_HOURS;
  }
}

/** Janela de trabalho do barbeiro no dia, em minutos do dia; null = folga/não trabalha. */
export function workWindow(hours: WeekHours, day: string, blocks: Block[], professionalId: string): [number, number] | null {
  const w = hours[String(weekday(day))];
  if (!w) return null;
  const start = at(day, w[0]), end = at(day, w[1]);
  const offAllDay = blocks.some((b) => b.professionalId === professionalId && b.kind === "folga"
    && Date.parse(b.startsAt) <= start && Date.parse(b.endsAt) >= end);
  return offAllDay ? null : [toMin(w[0]), toMin(w[1])];
}

/**
 * Por que esse horário não pode ser marcado (fora do expediente, folga, bloqueio
 * ou outro atendimento). null = pode marcar.
 */
export function slotProblem(
  professionalId: string, start: number, durationMin: number, hours: WeekHours, blocks: Block[], appointments: Busy[], ignoreId?: string,
): string | null {
  const day = dayOf(start);
  const win = workWindow(hours, day, blocks, professionalId);
  if (!win) return "Esse dia é folga desse barbeiro.";
  const end = start + durationMin * MIN;
  if (start < at(day, hhmmOf(win[0])) || end > at(day, hhmmOf(win[1]))) return `Fora do expediente (${hhmmOf(win[0])} às ${hhmmOf(win[1])}).`;
  const block = blocks.find((b) => b.professionalId === professionalId && start < Date.parse(b.endsAt) && Date.parse(b.startsAt) < end);
  if (block) return `Horário bloqueado: ${block.reason || (block.kind === "folga" ? "folga" : "bloqueio")}.`;
  const clash = appointments.some((a) => (a as { id?: string }).id !== ignoreId && a.professionalId === professionalId
    && (a.status === "agendado" || a.status === "confirmado")
    && start < Date.parse(a.startsAt) + Number(a.durationMin ?? 30) * MIN && Date.parse(a.startsAt) < end);
  return clash ? "Já tem um atendimento nesse horário." : null;
}

/** Horários livres de um barbeiro num dia, de 30 em 30 minutos, dentro do expediente. */
export function openSlots(
  day: string, durationMin: number, professionalId: string, hours: WeekHours, blocks: Block[], appointments: Busy[], now: number,
  window?: [string, string],
) {
  const win = workWindow(hours, day, blocks, professionalId);
  if (!win) return [];
  const from = Math.max(win[0], window ? toMin(window[0]) : 0);
  const to = Math.min(win[1], window ? toMin(window[1]) : 24 * 60);
  const out: string[] = [];
  for (let m = Math.ceil(from / 30) * 30; m + durationMin <= to; m += 30) {
    const start = at(day, hhmmOf(m));
    if (start < now + 30 * MIN) continue;
    if (!slotProblem(professionalId, start, durationMin, hours, blocks, appointments)) out.push(hhmmOf(m));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lista de espera
// ---------------------------------------------------------------------------
export type WaitEntry = {
  id: string; clientId: string; serviceId: string; professionalId: string | null;
  day: string; from: string; to: string; status: string;
};
export type WaitMatch = { entry: WaitEntry; professionalId: string; time: string; startsAt: string };

/** Primeira vaga que serve para cada pedido da lista de espera ainda ativo. */
export function waitlistMatches(
  entries: WaitEntry[], services: { id: string; durationMin: number }[], pros: { id: string; removedAt?: string | null; workHours?: unknown }[],
  blocks: Block[], appointments: Busy[], now: number,
): WaitMatch[] {
  const today = dayOf(now);
  const out: WaitMatch[] = [];
  for (const entry of entries) {
    if (entry.status !== "ativo" || entry.day < today) continue;
    const service = services.find((s) => s.id === entry.serviceId);
    if (!service) continue;
    const candidates = pros.filter((p) => !p.removedAt && (!entry.professionalId || p.id === entry.professionalId));
    for (const p of candidates) {
      const free = openSlots(entry.day, service.durationMin, p.id, parseHours(p.workHours), blocks, appointments, now, [entry.from, entry.to]);
      if (free.length) {
        out.push({ entry, professionalId: p.id, time: free[0], startsAt: new Date(at(entry.day, free[0])).toISOString() });
        break;
      }
    }
  }
  return out;
}

/** Folga de dias inteiros: do começo do primeiro dia ao fim do último. */
export function dayOffRange(fromDay: string, toDay: string) {
  return { startsAt: new Date(at(fromDay, "00:00")).toISOString(), endsAt: new Date(at(toDay, "00:00") + DAY - MIN).toISOString() };
}

/** Mensagem do aviso de vaga para quem está na lista de espera. */
export function waitlistMessage(v: { nome: string; barbearia: string; dia: string; hora: string; profissional: string; servico: string }) {
  return `Oi, ${v.nome}! Abriu um horário na ${v.barbearia}: ${v.dia} às ${v.hora} com o ${v.profissional} para ${v.servico}. Quer? Responda aqui que a gente já marca pra você.`;
}

export const longDayLabel = (day: string) =>
  new Date(`${day}T12:00:00${OFFSET}`).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "numeric" });
