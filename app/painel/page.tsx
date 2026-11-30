"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormEvent, ReactNode } from "react";
import { Effects, Icon, type IconName } from "../effects";
import { canContact, render, segmentClients, type Appointment as EngineAppointment, type Segment } from "../../lib/crm/engine";
import "../motion.css";
import "./painel.css";

// ---------------------------------------------------------------------------
// Tipos que a API (/api/painel) devolve
// ---------------------------------------------------------------------------
type Settings = {
  reminderEnabled: boolean; reminderMinutes: number; reminderTemplate: string;
  returnEnabled: boolean; returnGraceDays: number; returnMinVisits: number; returnTemplate: string;
  birthdayEnabled: boolean; birthdayDiscount: string; birthdayTemplate: string;
};
type Client = {
  id: string; name: string; phone: string; birthday: string | null; consent: boolean; optedOutAt: string | null;
  visits: number; lastVisit: string | null; intervalDays: number | null; returnDueAt: string | null;
};
type Service = { id: string; name: string; durationMin: number; priceCents: number; removedAt?: string | null };
type Professional = { id: string; name: string; removedAt?: string | null };
const current = <T extends { removedAt?: string | null }>(rows: T[]) => rows.filter((r) => !r.removedAt);
type Appointment = {
  id: string; clientId: string; startsAt: string; status: string; serviceId: string; professionalId: string;
  serviceName: string; professionalName: string; durationMin: number; priceCents: number; priceSet: boolean;
};
type Message = {
  id: string; clientId: string; kind: string; body: string; channel: string; sentAt: string;
  reply: string | null; replyText: string | null; repliedAt: string | null; appointmentId: string | null; campaignId: string | null;
  attachment?: string | null;
};
type Attachment =
  | { type: "image" | "video" | "audio" | "document"; url: string; name: string; size: number; mime: string; duration?: number }
  | { type: "location"; label: string; lat?: number; lng?: number };
const parseAttachment = (raw?: string | null): Attachment | null => { if (!raw) return null; try { return JSON.parse(raw) as Attachment; } catch { return null; } };
type Campaign = { id: string; name: string; segment: string; message: string; sentAt: string | null; recipients: number };
type Dashboard = {
  shop: { id: string; name: string; timezone: string } | null;
  settings: Settings; clients: Client[]; services: Service[]; professionals: Professional[];
  appointments: Appointment[]; messages: Message[]; campaigns: Campaign[];
};
type Act = (payload: Record<string, unknown>, success?: string) => Promise<Dashboard | false>;
type View = "inicio" | "agenda" | "conversas" | "clientes" | "campanhas" | "automacoes" | "cadastros";

const VIEWS: { id: View; label: string; short: string; icon: IconName }[] = [
  { id: "inicio", label: "Início", short: "Início", icon: "home" },
  { id: "agenda", label: "Agenda", short: "Agenda", icon: "calendar" },
  { id: "conversas", label: "Conversas", short: "Conversas", icon: "chat" },
  { id: "clientes", label: "Clientes", short: "Clientes", icon: "users" },
  { id: "campanhas", label: "Campanhas", short: "Promoções", icon: "megaphone" },
  { id: "automacoes", label: "Automações", short: "Robôs", icon: "bolt" },
  { id: "cadastros", label: "Serviços e equipe", short: "Equipe", icon: "scissors" },
];

const KIND_LABEL: Record<string, string> = { lembrete: "Lembrete", retorno: "Retorno", aniversario: "Aniversário", campanha: "Campanha", manual: "Mensagem" };
const STATUS_LABEL: Record<string, string> = { agendado: "Agendado", confirmado: "Confirmado", concluido: "Concluído", cancelado: "Cancelado", faltou: "Faltou" };
const REPLY_DEFAULT: Record<string, string> = { confirmar: "Sim, confirmado", cancelar: "Não vou conseguir ir", parar: "Parar" };
const SEGMENTS: { value: Segment; label: string }[] = [
  { value: "todos", label: "Todos os clientes" },
  { value: "inativos", label: "Inativos (mais de 30 dias sem vir)" },
  { value: "frequentes", label: "Frequentes (3+ visitas em 90 dias)" },
  { value: "aniversariantes_mes", label: "Aniversariantes do mês" },
];

// ---------------------------------------------------------------------------
// Datas no horário de Brasília (sem horário de verão desde 2019)
// ---------------------------------------------------------------------------
const TZ = "America/Sao_Paulo";
const OFFSET = "-03:00";
const DAY = 86_400_000;
const dayKey = (t: number | string) => new Date(typeof t === "string" ? Date.parse(t) : t).toLocaleDateString("en-CA", { timeZone: TZ });
const shiftDay = (key: string, n: number) => dayKey(Date.parse(`${key}T12:00:00${OFFSET}`) + n * DAY);
const minutesOfDay = (iso: string) => { const d = new Date(Date.parse(iso) - 3 * 3_600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const longDay = (key: string) => new Date(`${key}T12:00:00${OFFSET}`).toLocaleDateString("pt-BR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const when = (iso: string, now: number) => {
  const k = dayKey(iso), today = dayKey(now);
  if (k === today) return hhmm(iso);
  if (k === shiftDay(today, -1)) return "Ontem";
  return shortDate(iso);
};
/** "50" ou "50,00" → centavos. Vazio → null. */
const toCents = (v: string) => { const t = v.trim().replace(/\./g, "").replace(",", "."); if (!t) return null; const n = Math.round(Number(t) * 100); return Number.isFinite(n) && n >= 0 ? n : NaN; };
const priceLabel = (cents: number) => (cents > 0 ? money(cents) : "a combinar");
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: cents % 100 ? 2 : 0 });
const phoneView = (p: string) => p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p;
const initials = (n: string) => n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const firstName = (n: string) => n.trim().split(/\s+/)[0];
const active = (a: Appointment) => a.status === "agendado" || a.status === "confirmado";
const field = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? "").trim();

const DAY_START = 8 * 60;
const DAY_END = 20 * 60;
const HOUR_PX = 72;

// ---------------------------------------------------------------------------
export default function Painel() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [status, setStatus] = useState<"carregando" | "login" | "ok" | "erro">("carregando");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ text: string; bad?: boolean; key: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>("inicio");
  const [now, setNow] = useState(0);
  const [chatWith, setChatWith] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const count = useRef(-1);

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad, key: Math.random() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3800);
  }, []);

  const accept = useCallback((body: Dashboard, quiet = false) => {
    const fresh = count.current >= 0 ? (body.messages?.length ?? 0) - count.current : 0;
    count.current = body.messages?.length ?? 0;
    setData(body);
    setNow(Date.now());
    return quiet ? 0 : fresh;
  }, []);

  const load = useCallback(async () => {
    const res = await fetch("/api/painel", { cache: "no-store" });
    if (res.status === 401) return setStatus("login");
    const body = await res.json().catch(() => null) as (Dashboard & { error?: string }) | null;
    if (!res.ok || !body) { setError(body?.error ?? "Não foi possível carregar o painel."); return setStatus("erro"); }
    const fresh = accept(body);
    if (fresh > 0) say(`O CRM enviou ${fresh} mensage${fresh > 1 ? "ns" : "m"} pelo WhatsApp.`);
    setStatus("ok");
  }, [accept, say]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // Com o painel aberto, o CRM confere tudo a cada minuto.
    const timer = setInterval(load, 60_000);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => { clearTimeout(first); clearInterval(timer); clearInterval(clock); };
  }, [load]);

  const act: Act = useCallback(async (payload, success) => {
    setBusy(true);
    try {
      const res = await fetch("/api/painel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await res.json().catch(() => null) as (Dashboard & { error?: string }) | null;
      if (!res.ok || !body) { say(body?.error ?? "Tente novamente.", true); return false; }
      const manual = ["enviar_mensagem", "nova_campanha", "dados_exemplo", "reiniciar_exemplo"].includes(String(payload.action));
      const fresh = accept(body, manual);
      const auto = fresh > 0 ? ` O CRM enviou ${fresh} mensage${fresh > 1 ? "ns" : "m"}.` : "";
      if (success || auto) say((success ?? "") + auto);
      return body;
    } finally {
      setBusy(false);
    }
  }, [accept, say]);

  const openChat = (clientId: string) => { setChatWith(clientId); setView("conversas"); };

  if (status === "carregando") return <Shell><div className="pn-loading"><span className="live-dot" /> Carregando o painel…</div></Shell>;
  if (status === "login") {
    return <Shell><section className="pn-card pn-narrow glow">
      <span className="eyebrow">Painel da barbearia</span>
      <h1>Entre para abrir sua agenda e o CRM.</h1>
      <a className="cta" href="/signin-with-chatgpt?return_to=/painel">Entrar</a>
    </section></Shell>;
  }
  if (status === "erro" || !data) return <Shell><p className="pn-alert">{error}</p></Shell>;

  if (!data.shop) {
    return <Shell><section className="pn-card pn-narrow glow">
      <span className="eyebrow">Bem-vindo à Barbermark</span>
      <h1>Qual é o nome da sua barbearia?</h1>
      <p className="pn-sub">Depois você pode carregar um exemplo completo para ver a agenda, as conversas e o CRM funcionando.</p>
      <form className="pn-form" onSubmit={(e) => { e.preventDefault(); act({ action: "criar_barbearia", name: field(e, "name") }); }}>
        <label>Nome da barbearia<input id="shop-name" name="name" required maxLength={80} placeholder="Ex.: Barbearia do Caio" /></label>
        <button className="cta" disabled={busy}>Criar minha barbearia</button>
      </form>
    </section><Toast toast={toast} /></Shell>;
  }

  const props = { data, busy, act, now, openChat, setView, say };
  const replies = data.messages.filter((m) => m.reply && m.repliedAt && now - Date.parse(m.repliedAt) < DAY).length;

  return <Shell>
    <div className="pn-app">
      <aside className="pn-side">
        <Link href="/" className="pn-logo"><img src="/logo-green.png" alt="Barbermark" width={138} /></Link>
        <div className="pn-shop"><span className="avatar">{initials(data.shop.name)}</span><div><b>{data.shop.name}</b><small><i className="live-dot" /> WhatsApp conectado</small></div></div>
        <nav aria-label="Seções do painel">
          {VIEWS.map((v) => <button key={v.id} type="button" className={view === v.id ? "on" : ""} aria-current={view === v.id ? "page" : undefined} onClick={() => setView(v.id)}>
            <Icon name={v.icon} size={18} /><span className="long">{v.label}</span><span className="short">{v.short}</span>{v.id === "conversas" && replies > 0 && <em>{replies}</em>}
          </button>)}
        </nav>
        <button type="button" className="pn-run" disabled={busy} onClick={() => act({ action: "rodar_crm" }, "CRM verificado.")}><Icon name="bolt" /> Rodar CRM agora</button>
        <p className="pn-sim">Modo de teste: as mensagens aparecem aqui como se fossem pelo WhatsApp.</p>
      </aside>
      <main className={"pn-main" + (view === "conversas" ? " fixed" : "")} key={view}>
        {data.clients.length === 0 && <Empty busy={busy} act={act} />}
        {view === "inicio" && <Inicio {...props} />}
        {view === "agenda" && <Agenda {...props} />}
        {view === "conversas" && <Conversas {...props} chatWith={chatWith} setChatWith={setChatWith} />}
        {view === "clientes" && <Clientes {...props} />}
        {view === "campanhas" && <Campanhas {...props} />}
        {view === "automacoes" && <Automacoes key={JSON.stringify(data.settings)} {...props} />}
        {view === "cadastros" && <Cadastros {...props} />}
      </main>
    </div>
    <Toast toast={toast} />
  </Shell>;
}

type Props = { data: Dashboard; busy: boolean; act: Act; now: number; openChat: (id: string) => void; setView: (v: View) => void; say: (text: string, bad?: boolean) => void };

function Shell({ children }: { children: ReactNode }) {
  return <div className="pn"><Effects />{children}</div>;
}

function Toast({ toast }: { toast: { text: string; bad?: boolean; key: number } | null }) {
  if (!toast) return null;
  return <div className={"pn-toast" + (toast.bad ? " bad" : "")} role="status" key={toast.key}><Icon name={toast.bad ? "x" : "check"} /> {toast.text}</div>;
}

function Head({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return <header className="pn-head"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1></div>{children && <div className="pn-head-actions">{children}</div>}</header>;
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  // Abre na raiz do painel, acima da barra de navegação.
  const host = typeof document !== "undefined" ? document.querySelector(".pn") : null;
  const node = <div className="pn-drawer-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="pn-drawer" role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><button type="button" className="pn-icon-btn" aria-label="Fechar" onClick={onClose}><Icon name="x" size={18} /></button></header>
      {children}
    </section>
  </div>;
  return host ? createPortal(node, host) : node;
}

function Empty({ busy, act }: { busy: boolean; act: Act }) {
  return <section className="pn-card pn-empty glow">
    <div>
      <span className="eyebrow">Comece por aqui</span>
      <h2>Carregue uma barbearia de exemplo completa.</h2>
      <p className="pn-sub">3 barbeiros, 16 clientes com 3 meses de histórico, a agenda de hoje e de amanhã cheia e conversas pelo WhatsApp já acontecendo. O CRM começa a trabalhar na hora: lembrete, convite de retorno e parabéns.</p>
    </div>
    <button className="cta" type="button" disabled={busy} onClick={() => act({ action: "dados_exemplo" }, "Exemplo carregado. O CRM já mandou o lembrete, o convite de retorno e os parabéns: veja em Conversas.")}>{busy ? "Carregando…" : "Carregar exemplo completo"}</button>
  </section>;
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
function Inicio({ data, now, busy, openChat, setView }: Props) {
  const today = dayKey(now);
  const todays = data.appointments.filter((a) => dayKey(a.startsAt) === today && a.status !== "cancelado");
  const revenue = todays.filter((a) => a.status !== "faltou").reduce((s, a) => s + a.priceCents, 0);
  const done = todays.filter((a) => a.status === "concluido").reduce((s, a) => s + a.priceCents, 0);
  const team = current(data.professionals);
  const capacity = Math.max(1, team.length) * (DAY_END - DAY_START - 120);
  const booked = todays.filter((a) => a.status !== "faltou").reduce((s, a) => s + a.durationMin, 0);
  const occupancy = Math.min(100, Math.round((booked / capacity) * 100));
  const sentToday = data.messages.filter((m) => dayKey(m.sentAt) === today);
  const confirmed = data.messages.filter((m) => m.kind === "lembrete" && m.reply === "confirmar").length;
  const reminders = data.messages.filter((m) => m.kind === "lembrete").length;
  const next = data.appointments.filter((a) => active(a) && Date.parse(a.startsAt) + a.durationMin * 60_000 > now).slice(0, 6);
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  const due = data.clients.filter((c) => c.returnDueAt && Date.parse(c.returnDueAt) < now + 7 * DAY && canContact(c))
    .sort((a, b) => a.returnDueAt!.localeCompare(b.returnDueAt!)).slice(0, 5);

  // Faturamento dos últimos 14 dias (atendimentos concluídos)
  const days = Array.from({ length: 14 }, (_, i) => shiftDay(today, i - 13));
  const perDay = days.map((k) => data.appointments.filter((a) => a.status === "concluido" && dayKey(a.startsAt) === k).reduce((s, a) => s + a.priceCents, 0));
  const max = Math.max(1, ...perDay);
  const total14 = perDay.reduce((s, v) => s + v, 0);
  const hour = Number(new Date(now).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit" }));
  const hello = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";

  return <>
    <Head eyebrow={longDay(today)} title={<>{hello}, <em>{data.shop!.name}</em>.</>}>
      <button type="button" className="cta" onClick={() => setView("agenda")}><Icon name="plus" /> Novo horário</button>
    </Head>
    <div className="pn-kpis">
      <Kpi icon="calendar" label="Atendimentos hoje" value={String(todays.filter((a) => a.status !== "faltou").length)} note={`${todays.filter((a) => a.status === "concluido").length} concluídos`} />
      <Kpi icon="money" label="Faturamento previsto" value={money(revenue)} note={`${money(done)} já no caixa`} />
      <Kpi icon="clock" label="Ocupação da agenda" value={`${occupancy}%`} note={`${team.length} barbeiros na equipe`} meter={occupancy} />
      <Kpi icon="chat" label="Mensagens do CRM hoje" value={String(sentToday.length)} note={reminders ? `${Math.round((confirmed / reminders) * 100)}% confirmam pelo WhatsApp` : "Nenhum lembrete ainda"} />
    </div>
    <div className="pn-grid2">
      <section className="pn-card glow pn-chart-card">
        <div className="pn-card-head"><div><small>Faturamento · últimos 14 dias</small><strong>{money(total14)}</strong></div><span className="pn-pill">Atendimentos concluídos</span></div>
        <div className="pn-chart" role="img" aria-label="Faturamento por dia nos últimos 14 dias">
          {perDay.map((v, i) => <div key={days[i]} className={"pn-bar" + (i === 13 ? " today" : "")} title={`${shortDate(days[i] + "T12:00:00" + OFFSET)}: ${money(v)}`}>
            <i style={{ height: `${Math.max(3, (v / max) * 100)}%`, animationDelay: `${i * 35}ms` }} />
            <small>{i % 2 === 1 ? Number(days[i].slice(8)) : ""}</small>
          </div>)}
        </div>
      </section>
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>Próximos atendimentos</small><strong>{next.length ? `${next.length} na fila` : "Agenda livre"}</strong></div><button type="button" className="pn-link" onClick={() => setView("agenda")}>Ver agenda <Icon name="right" /></button></div>
        <ul className="pn-next">
          {next.map((a) => <li key={a.id}>
            <span className="pn-time">{dayKey(a.startsAt) === today ? hhmm(a.startsAt) : `${shortDate(a.startsAt)} ${hhmm(a.startsAt)}`}</span>
            <div><b>{name(a.clientId)}</b><small>{a.serviceName} · {a.professionalName}</small></div>
            <span className={`tag ${a.status}`}>{STATUS_LABEL[a.status]}</span>
          </li>)}
          {!next.length && <li className="pn-muted">Nenhum horário marcado daqui pra frente.</li>}
        </ul>
      </section>
    </div>
    <div className="pn-grid2">
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>Conversas recentes</small><strong>WhatsApp</strong></div><button type="button" className="pn-link" onClick={() => setView("conversas")}>Abrir <Icon name="right" /></button></div>
        <ul className="pn-convos">
          {threads(data).slice(0, 5).map((t) => <li key={t.client.id}><button type="button" onClick={() => openChat(t.client.id)}>
            <span className="avatar">{initials(t.client.name)}</span>
            <div><b>{t.client.name}</b><small>{t.preview}</small></div>
            <span className="pn-meta"><small>{when(t.at, now)}</small><em className={"kind " + t.kind}>{KIND_LABEL[t.kind]}</em></span>
          </button></li>)}
          {!data.messages.length && <li className="pn-muted">As conversas do CRM aparecem aqui.</li>}
        </ul>
      </section>
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>Hora de voltar</small><strong>Convites de retorno</strong></div></div>
        <ul className="pn-next">
          {due.map((c) => <li key={c.id}>
            <span className="avatar sm">{initials(c.name)}</span>
            <div><b>{c.name}</b><small>Volta a cada {c.intervalDays} dias · convite {Date.parse(c.returnDueAt!) <= now ? "enviado" : `em ${shortDate(c.returnDueAt!)}`}</small></div>
            <button type="button" className="mini" disabled={busy} onClick={() => openChat(c.id)}>Conversar</button>
          </li>)}
          {!due.length && <li className="pn-muted">Nenhum cliente atrasado. O CRM avisa quando alguém passar do ritmo de sempre.</li>}
        </ul>
      </section>
    </div>
  </>;
}

function Kpi({ icon, label, value, note, meter }: { icon: IconName; label: string; value: string; note: string; meter?: number }) {
  return <section className="pn-card pn-kpi glow">
    <span className="pn-kpi-icon"><Icon name={icon} size={18} /></span>
    <small>{label}</small>
    <strong>{value}</strong>
    {meter !== undefined && <div className="pn-meter"><i style={{ width: `${meter}%` }} /></div>}
    <span className="pn-note">{note}</span>
  </section>;
}

// ---------------------------------------------------------------------------
// Agenda (grade por barbeiro)
// ---------------------------------------------------------------------------
function Agenda({ data, now, act, busy, openChat }: Props) {
  const [day, setDay] = useState(() => dayKey(now));
  const [draft, setDraft] = useState<{ professionalId: string; time: string } | null>(null);
  const [open, setOpen] = useState<Appointment | null>(null);
  const today = dayKey(now);
  const list = data.appointments.filter((a) => dayKey(a.startsAt) === day && a.status !== "cancelado");
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  const hours = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => DAY_START / 60 + i);
  const nowMin = minutesOfDay(new Date(now).toISOString());
  const dayRevenue = list.filter((a) => a.status !== "faltou").reduce((s, a) => s + a.priceCents, 0);
  // Quem saiu da equipe só aparece nos dias em que atendeu.
  const cols = data.professionals.filter((p) => !p.removedAt || list.some((a) => a.professionalId === p.id));
  const closeDraft = useCallback(() => setDraft(null), []);
  const closeOpen = useCallback(() => setOpen(null), []);

  function pickSlot(e: React.MouseEvent<HTMLDivElement>, professionalId: string) {
    if ((e.target as HTMLElement).closest(".pn-appt")) return;
    if (data.professionals.find((p) => p.id === professionalId)?.removedAt) return;
    const r = e.currentTarget.getBoundingClientRect();
    const min = DAY_START + Math.floor(((e.clientY - r.top) / HOUR_PX) * 60 / 15) * 15;
    const t = Math.min(DAY_END - 15, Math.max(DAY_START, min));
    setDraft({ professionalId, time: `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` });
  }

  return <>
    <Head eyebrow="Agenda" title={<span className="pn-day">{longDay(day)}</span>}>
      <div className="pn-daynav">
        <button type="button" className="pn-icon-btn" aria-label="Dia anterior" onClick={() => setDay(shiftDay(day, -1))}><Icon name="left" size={18} /></button>
        <button type="button" className={"mini" + (day === today ? " on" : "")} onClick={() => setDay(today)}>Hoje</button>
        <button type="button" className="pn-icon-btn" aria-label="Próximo dia" onClick={() => setDay(shiftDay(day, 1))}><Icon name="right" size={18} /></button>
      </div>
      <button type="button" className="cta" onClick={() => setDraft({ professionalId: current(data.professionals)[0]?.id ?? "", time: "10:00" })}><Icon name="plus" /> Novo horário</button>
    </Head>
    <div className="pn-agenda-sum">
      <span><b>{list.filter((a) => a.status !== "faltou").length}</b> atendimentos</span>
      <span><b>{money(dayRevenue)}</b> previstos</span>
      <span><b>{list.filter((a) => a.status === "confirmado").length}</b> confirmados pelo WhatsApp</span>
      <span className="pn-hint">Clique num horário livre para marcar</span>
    </div>
    <section className="pn-card pn-agenda glow">
      <div className="pn-cal" style={{ ["--cols" as string]: cols.length || 1 }}>
        <div className="pn-cal-head"><span />{cols.map((p) => <b key={p.id}><span className="avatar sm">{initials(p.name)}</span>{p.name}</b>)}</div>
        <div className="pn-cal-body" style={{ height: ((DAY_END - DAY_START) / 60) * HOUR_PX }}>
          <div className="pn-hours">{hours.map((h) => <small key={h} style={{ top: (h * 60 - DAY_START) / 60 * HOUR_PX }}>{String(h).padStart(2, "0")}:00</small>)}</div>
          {cols.map((p) => <div key={p.id} className="pn-col" onClick={(e) => pickSlot(e, p.id)}>
            {list.filter((a) => a.professionalId === p.id).map((a) => {
              const top = (minutesOfDay(a.startsAt) - DAY_START) / 60 * HOUR_PX;
              const h = Math.max(26, a.durationMin / 60 * HOUR_PX - 4);
              if (top < 0 || top > (DAY_END - DAY_START) / 60 * HOUR_PX) return null;
              return <button type="button" key={a.id} className={`pn-appt ${a.status}` + (h < 44 ? " tiny" : "")} style={{ top, height: h }} onClick={() => setOpen(a)}>
                <b>{name(a.clientId)}</b><small>{hhmm(a.startsAt)} · {a.serviceName}</small>
              </button>;
            })}
          </div>)}
          {day === today && nowMin >= DAY_START && nowMin <= DAY_END && <div className="pn-now" style={{ top: (nowMin - DAY_START) / 60 * HOUR_PX }}><span>{hhmm(new Date(now).toISOString())}</span></div>}
        </div>
      </div>
    </section>
    {draft && <NewBooking data={data} day={day} draft={draft} busy={busy} act={act} onClose={closeDraft} />}
    {open && <AppointmentDrawer appt={open} client={data.clients.find((c) => c.id === open.clientId)} busy={busy} act={act} openChat={openChat} onClose={closeOpen} />}
  </>;
}

function AppointmentDrawer({ appt, client, busy, act, openChat, onClose }: { appt: Appointment; client?: Client; busy: boolean; act: Act; openChat: (id: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(appt.priceCents > 0 ? (appt.priceCents / 100).toFixed(2).replace(".", ",") : "");
  const cents = toCents(value);
  const bad = Number.isNaN(cents);
  const run = async (payload: Record<string, unknown>, msg: string) => { if (await act(payload, msg)) onClose(); };
  const name = client?.name ?? "Cliente";
  return <Drawer title="Atendimento" onClose={onClose}>
    <div className="pn-detail">
      <div className="pn-detail-top"><span className="avatar">{initials(name)}</span><div><b>{name}</b><small>{phoneView(client?.phone ?? "")}</small></div><span className={`tag ${appt.status}`}>{STATUS_LABEL[appt.status]}</span></div>
      <dl>
        <dt>Quando</dt><dd>{longDay(dayKey(appt.startsAt))}, {hhmm(appt.startsAt)}</dd>
        <dt>Serviço</dt><dd>{appt.serviceName} · {appt.durationMin} min</dd>
        <dt>Barbeiro</dt><dd>{appt.professionalName}</dd>
      </dl>
      <div className="pn-value">
        <label htmlFor="ap-value">Valor do atendimento</label>
        <div className="pn-money"><span>R$</span><input id="ap-value" inputMode="decimal" placeholder="a combinar" value={value} onChange={(e) => setValue(e.target.value)} /></div>
        <small>{bad ? "Digite só números, por exemplo 45 ou 45,50." : appt.priceSet ? "Valor definido por quem atendeu." : "Sugestão do serviço. Quem atende pode mudar."}</small>
        {cents !== null && !bad && cents !== appt.priceCents && <button type="button" className="mini" disabled={busy} onClick={() => run({ action: "valor_agendamento", appointmentId: appt.id, priceCents: cents }, "Valor atualizado.")}>Salvar valor</button>}
      </div>
      <div className="pn-actions">
        {appt.status === "agendado" && <button type="button" className="cta" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "confirmado" }, "Horário confirmado.")}>Confirmar</button>}
        {active(appt) && <button type="button" className="cta" disabled={busy || bad || cents === null} title={cents === null ? "Digite o valor cobrado" : undefined}
          onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "concluido", priceCents: cents ?? undefined }, `Atendimento concluído: ${money(cents ?? 0)} no caixa.`)}>
          Concluir e cobrar {cents !== null && !bad ? money(cents) : ""}</button>}
        {active(appt) && <button type="button" className="mini" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "faltou" }, "Marcado como falta.")}>Cliente faltou</button>}
        {active(appt) && <button type="button" className="mini danger" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "cancelado" }, "Horário cancelado.")}>Cancelar horário</button>}
        <button type="button" className="mini" onClick={() => openChat(appt.clientId)}><Icon name="chat" /> Abrir conversa</button>
      </div>
    </div>
  </Drawer>;
}

function NewBooking({ data, day, draft, busy, act, onClose }: { data: Dashboard; day: string; draft: { professionalId: string; time: string }; busy: boolean; act: Act; onClose: () => void }) {
  const services = current(data.services);
  const team = current(data.professionals);
  const ready = data.clients.length && services.length && team.length;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const startsAt = new Date(`${field(e, "date")}T${field(e, "time")}:00${OFFSET}`).toISOString();
    const priceCents = toCents(field(e, "price"));
    if (Number.isNaN(priceCents)) return;
    if (await act({ action: "novo_agendamento", clientId: field(e, "clientId"), serviceId: field(e, "serviceId"), professionalId: field(e, "professionalId"), startsAt, priceCents }, "Horário marcado.")) onClose();
  }
  return <Drawer title="Novo horário" onClose={onClose}>
    {!ready ? <p className="pn-muted">Cadastre ao menos um cliente, um serviço e um barbeiro.</p> : <form className="pn-form" onSubmit={submit}>
      <label>Cliente<select id="nb-client" name="clientId" required>{[...data.clients].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Serviço<select id="nb-service" name="serviceId" required>{services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min · {priceLabel(s.priceCents)}</option>)}</select></label>
      <label>Valor combinado (opcional)<div className="pn-money"><span>R$</span><input id="nb-price" name="price" inputMode="decimal" placeholder="usa o preço do serviço" pattern="[0-9.]*([,][0-9]{1,2})?" /></div></label>
      <label>Barbeiro<select id="nb-pro" name="professionalId" defaultValue={draft.professionalId} required>{team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <div className="pn-pair">
        <label>Dia<input id="nb-date" type="date" name="date" defaultValue={day} required /></label>
        <label>Hora<input id="nb-time" type="time" name="time" step={300} defaultValue={draft.time} required /></label>
      </div>
      <p className="pn-muted small">Se o cliente autorizou mensagens, o CRM manda o lembrete pelo WhatsApp antes do horário.</p>
      <button className="cta" disabled={busy}>Marcar horário</button>
    </form>}
  </Drawer>;
}

// ---------------------------------------------------------------------------
// Conversas (WhatsApp)
// ---------------------------------------------------------------------------
type Thread = { client: Client; at: string; preview: string; kind: string; messages: Message[] };
function threads(data: Dashboard): Thread[] {
  const by = new Map<string, Message[]>();
  for (const m of data.messages) by.set(m.clientId, [...(by.get(m.clientId) ?? []), m]);
  return [...by.entries()].flatMap(([id, msgs]) => {
    const client = data.clients.find((c) => c.id === id);
    if (!client) return [];
    const sorted = [...msgs].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    const last = sorted[sorted.length - 1];
    const lastAt = last.repliedAt && last.repliedAt > last.sentAt ? last.repliedAt : last.sentAt;
    const preview = last.reply ? (last.replyText || REPLY_DEFAULT[last.reply] || "") : last.body;
    return [{ client, at: lastAt, preview, kind: last.kind, messages: sorted }];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

function Conversas({ data, now, act, busy, say, chatWith, setChatWith }: Props & { chatWith: string | null; setChatWith: (id: string | null) => void }) {
  const all = threads(data);
  const [query, setQuery] = useState("");
  const [mobileChat, setMobileChat] = useState(Boolean(chatWith));
  const current = chatWith ?? all[0]?.client.id ?? null;
  const client = data.clients.find((c) => c.id === current) ?? null;
  const thread = all.find((t) => t.client.id === current);
  const body = useRef<HTMLDivElement>(null);
  const shown = all.filter((t) => t.client.name.toLowerCase().includes(query.toLowerCase()));
  // Cliente sem conversa ainda (aberto pela agenda ou pela lista de clientes)
  const list: Thread[] = client && !thread ? [{ client, at: new Date(now).toISOString(), preview: "Nova conversa", kind: "manual", messages: [] }, ...shown] : shown;
  const pending = thread?.messages.filter((m) => !m.reply).slice(-1)[0];
  const [adding, setAdding] = useState(false);
  const closeAdding = useCallback(() => setAdding(false), []);

  async function addContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const phone = field(e, "phone").replace(/\D/g, "");
    const res = await act({ action: "novo_cliente", name: field(e, "name"), phone, birthday: field(e, "birthday"), consent: new FormData(form).get("consent") === "on" }, "Contato adicionado.");
    if (!res) return;
    const created = res.clients.find((c) => c.phone === phone);
    setAdding(false);
    if (created) { setChatWith(created.id); setMobileChat(true); }
  }

  useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight, behavior: "smooth" }); }, [current, data.messages.length]);

  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  return <>
    <Head eyebrow="WhatsApp" title="Conversas">
      <button type="button" className="cta" onClick={() => setAdding(true)}><Icon name="plus" /> Novo contato</button>
    </Head>
    <section className={"pn-card pn-inbox glow" + (mobileChat ? " show-chat" : "")}>
      <aside className="pn-threads">
        <div className="pn-threads-top">
          <label className="pn-search"><Icon name="search" /><input id="chat-search" placeholder="Buscar cliente" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <button type="button" className="pn-icon-btn" aria-label="Novo contato" title="Novo contato" onClick={() => setAdding(true)}><Icon name="plus" size={18} /></button>
        </div>
        <ul>
          {list.map((t) => <li key={t.client.id}><button type="button" className={t.client.id === current ? "on" : ""} onClick={() => { setChatWith(t.client.id); setMobileChat(true); }}>
            <span className="avatar">{initials(t.client.name)}</span>
            <div><b>{t.client.name}</b><small>{t.preview}</small></div>
            <span className="pn-meta"><small>{when(t.at, now)}</small><em className={"kind " + t.kind}>{KIND_LABEL[t.kind]}</em></span>
          </button></li>)}
          {!list.length && <li className="pn-muted pad">Nenhuma conversa ainda.</li>}
        </ul>
      </aside>
      <div className={"pn-chat" + (dragging ? " dragging" : "")}
        onDragOver={(e) => { if (client && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f && client) setFile(f); }}>
        {dragging && <div className="pn-drop"><Icon name="plus" size={28} /> Solte para anexar</div>}
        {client ? <>
          <div className="pn-chat-top">
            <button type="button" className="pn-icon-btn pn-back" aria-label="Voltar para conversas" onClick={() => setMobileChat(false)}><Icon name="left" size={18} /></button>
            <span className="avatar">{initials(client.name)}</span>
            <div><b>{client.name}</b><small>{phoneView(client.phone)} · {canContact(client) ? "WhatsApp" : client.optedOutAt ? "pediu para não receber" : "sem autorização"}</small></div>
          </div>
          <div className="pn-chat-body" ref={body}>
            {thread?.messages.map((m) => <div key={m.id} className="pn-msgs">
              <p className={"msg crm" + (m.attachment ? " media" : "")}>{m.kind !== "manual" && <span className="pn-msg-tag">{KIND_LABEL[m.kind]}</span>}<AttachmentView a={parseAttachment(m.attachment)} />{m.body}<time>{when(m.sentAt, now)}{dayKey(m.sentAt) !== dayKey(now) ? ` ${hhmm(m.sentAt)}` : ""} ✓✓</time></p>
              {m.reply && <p className="msg cliente">{m.replyText || REPLY_DEFAULT[m.reply]}<time>{m.repliedAt ? hhmm(m.repliedAt) : ""}</time></p>}
              {m.reply === "confirmar" && m.appointmentId && <p className="msg agenda"><Icon name="calendar" /> Horário confirmado na agenda</p>}
              {m.reply === "cancelar" && m.appointmentId && <p className="msg agenda off"><Icon name="x" /> Horário cancelado e liberado na agenda</p>}
              {m.reply === "parar" && <p className="msg agenda off"><Icon name="x" /> Cliente não recebe mais mensagens automáticas</p>}
            </div>)}
            {!thread && <p className="pn-muted center">Nenhuma mensagem ainda. Escreva abaixo para começar a conversa.</p>}
          </div>
          {pending && <div className="pn-simulate">
            <small>Simular resposta do cliente:</small>
            {pending.appointmentId && <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: pending.id, reply: "confirmar" }, "Cliente confirmou. Agenda atualizada.")}>“Sim, confirmo”</button>}
            {pending.appointmentId && <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: pending.id, reply: "cancelar" }, "Cliente cancelou. Horário liberado.")}>“Não vou”</button>}
            <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: pending.id, reply: "parar" }, "Cliente saiu da lista.")}>“Parar”</button>
          </div>}
          <Composer key={client.id} client={client} busy={busy} act={act} say={say} file={file} setFile={setFile} />
        </> : <p className="pn-muted center pad">Escolha uma conversa ou adicione um contato.</p>}
      </div>
    </section>
    {adding && <Drawer title="Novo contato" onClose={closeAdding}>
      <form className="pn-form" onSubmit={addContact}>
        <label>Nome<input id="ct-name" name="name" required maxLength={120} autoFocus /></label>
        <label>WhatsApp com DDD<input id="ct-phone" name="phone" required inputMode="tel" placeholder="(11) 99999-9999" /></label>
        <label>Data de nascimento (opcional)<input id="ct-birthday" type="date" name="birthday" /></label>
        <label className="pn-check"><input id="ct-consent" type="checkbox" name="consent" defaultChecked /> O cliente autorizou receber mensagens da barbearia pelo WhatsApp</label>
        <p className="pn-muted small">O contato vira cliente da barbearia e a conversa abre em seguida.</p>
        <button className="cta" disabled={busy}>Adicionar e abrir conversa</button>
      </form>
    </Drawer>}
  </>;
}

const fileSize = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const mapUrl = (a: { label: string; lat?: number; lng?: number }) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.lat !== undefined && a.lng !== undefined ? `${a.lat},${a.lng}` : a.label)}`;
const kindOf = (mime: string): "image" | "video" | "audio" | "document" =>
  mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "document";
const EMOJIS = "😀 😂 😍 😎 🤝 👍 👊 🙏 👏 🔥 💈 ✂️ 💇‍♂️ 🧔 🪒 💯 ✅ ❤️ 🎉 🎂 🎁 📅 ⏰ 📍 💰 💳 😉 🙌 🤙 😅 🤔 😴".split(" ");

function AttachmentView({ a }: { a: Attachment | null }) {
  if (!a) return null;
  if (a.type === "location") {
    return <a className="pn-att loc" href={mapUrl(a)} target="_blank" rel="noopener noreferrer">
      <span className="pn-att-map"><Icon name="pin" size={22} /></span>
      <span><b>{a.label}</b><small>Abrir no mapa</small></span>
    </a>;
  }
  if (a.type === "image") return <a className="pn-att img" href={a.url} target="_blank" rel="noopener noreferrer"><img src={a.url} alt={a.name} loading="lazy" /></a>;
  if (a.type === "video") return <video className="pn-att vid" src={a.url} controls preload="metadata" />;
  if (a.type === "audio") return <span className="pn-att aud"><Icon name="mic" size={18} /><audio src={a.url} controls preload="metadata" />{a.duration ? <small>{clock(a.duration)}</small> : null}</span>;
  return <a className="pn-att doc" href={a.url} target="_blank" rel="noopener noreferrer"><span className="pn-att-icon"><Icon name="file" size={20} /></span><span><b>{a.name}</b><small>{fileSize(a.size)} · abrir</small></span></a>;
}

async function upload(file: File) {
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/painel/arquivo", { method: "POST", body: form });
  const body = await res.json().catch(() => null) as { url?: string; name?: string; size?: number; mime?: string; error?: string } | null;
  if (!res.ok || !body?.url) throw new Error(body?.error ?? "Não foi possível enviar o arquivo.");
  return { url: body.url, name: body.name ?? file.name, size: body.size ?? file.size, mime: body.mime ?? file.type };
}

function Composer({ client, busy, act, say, file, setFile }: { client: Client; busy: boolean; act: Act; say: (t: string, bad?: boolean) => void; file: File | null; setFile: (f: File | null) => void }) {
  const [text, setText] = useState("");
  const [menu, setMenu] = useState<"emoji" | "attach" | null>(null);
  const [sending, setSending] = useState(false);
  const [rec, setRec] = useState<{ started: number; secs: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const discard = useRef(false);
  const ticker = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  const mediaPick = useRef<HTMLInputElement>(null);
  const docPick = useRef<HTMLInputElement>(null);
  const audioPick = useRef<HTMLInputElement>(null);
  const cameraPick = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file && file.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => { clearInterval(ticker.current); recorder.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  const working = busy || sending;

  async function send(attachment?: Attachment) {
    const body = text.trim();
    if (working || (!body && !file && !attachment)) return;
    setSending(true);
    try {
      let att = attachment;
      if (!att && file) {
        const up = await upload(file);
        att = { type: kindOf(up.mime || file.type), ...up };
      }
      if (await act({ action: "enviar_mensagem", clientId: client.id, body, attachment: att })) {
        setText(""); setFile(null);
        if (box.current) box.current.style.height = "";
      }
    } catch (e) {
      say(e instanceof Error ? e.message : "Não foi possível enviar.", true);
    } finally {
      setSending(false);
    }
  }

  async function startRecording() {
    setMenu(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      say("Este navegador não grava áudio. Use o botão de anexo para mandar um arquivo de áudio.", true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = []; discard.current = false;
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(ticker.current);
        const secs = rec ? rec.secs : 0;
        setRec(null);
        if (discard.current || !chunks.current.length) return;
        const type = r.mimeType || "audio/webm";
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const f = new File(chunks.current, `audio-${Date.now()}.${ext}`, { type });
        setSending(true);
        try {
          const up = await upload(f);
          await act({ action: "enviar_mensagem", clientId: client.id, body: "", attachment: { type: "audio", ...up, duration: Math.max(1, Math.round(secs)) } });
        } catch (e) {
          say(e instanceof Error ? e.message : "Não foi possível enviar o áudio.", true);
        } finally {
          setSending(false);
        }
      };
      recorder.current = r;
      r.start();
      const started = Date.now();
      setRec({ started, secs: 0 });
      ticker.current = setInterval(() => setRec((v) => (v ? { ...v, secs: (Date.now() - v.started) / 1000 } : v)), 250);
    } catch {
      say("O microfone não foi liberado. Permita o microfone no navegador ou anexe um arquivo de áudio.", true);
    }
  }
  const stopRecording = (cancel: boolean) => { discard.current = cancel; recorder.current?.stop(); };

  function shareLocation() {
    setMenu(null);
    let saved = "";
    try { saved = localStorage.getItem("barbermark.endereco") ?? ""; } catch { /* sem armazenamento */ }
    setLocating(true);
    setAddress(saved);
  }
  const [address, setAddress] = useState("");
  async function sendAddress(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const label = address.trim();
    if (!label) return;
    try { localStorage.setItem("barbermark.endereco", label); } catch { /* sem armazenamento */ }
    setLocating(false);
    await send({ type: "location", label });
  }
  function useMyLocation() {
    if (!navigator.geolocation) { say("Este navegador não informa a localização. Digite o endereço.", true); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); send({ type: "location", label: "Localização atual", lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }); },
      () => say("A localização não foi liberada. Digite o endereço.", true),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ""; setMenu(null); box.current?.focus(); };
  const canSend = Boolean(text.trim() || file);

  return <div className="pn-composer">
    {file && <div className="pn-pending">
      {preview ? <img src={preview} alt="" /> : <span className="pn-att-icon"><Icon name={kindOf(file.type) === "audio" ? "mic" : "file"} size={20} /></span>}
      <div><b>{file.name}</b><small>{fileSize(file.size)} · escreva uma legenda se quiser e envie</small></div>
      <button type="button" className="pn-icon-btn sm" aria-label="Tirar anexo" onClick={() => setFile(null)}><Icon name="x" /></button>
    </div>}
    {menu === "emoji" && <div className="pn-pop emoji" role="menu">{EMOJIS.map((em) => <button key={em} type="button" onClick={() => { setText((t) => t + em); box.current?.focus(); }}>{em}</button>)}</div>}
    {menu === "attach" && <div className="pn-pop attach" role="menu">
      <button type="button" onClick={() => mediaPick.current?.click()}><span className="c1"><Icon name="image" size={18} /></span>Fotos e vídeos</button>
      <button type="button" onClick={() => cameraPick.current?.click()}><span className="c2"><Icon name="camera" size={18} /></span>Câmera</button>
      <button type="button" onClick={() => docPick.current?.click()}><span className="c3"><Icon name="file" size={18} /></span>Documento</button>
      <button type="button" onClick={() => audioPick.current?.click()}><span className="c4"><Icon name="mic" size={18} /></span>Áudio</button>
      <button type="button" onClick={shareLocation}><span className="c5"><Icon name="pin" size={18} /></span>Localização</button>
    </div>}
    <input ref={mediaPick} type="file" accept="image/*,video/*" hidden onChange={pick} />
    <input ref={cameraPick} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
    <input ref={docPick} type="file" hidden onChange={pick} />
    <input ref={audioPick} type="file" accept="audio/*" hidden onChange={pick} />
    {locating && <form className="pn-locate" onSubmit={sendAddress}>
      <Icon name="pin" size={18} />
      <input id="loc-address" autoFocus value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Endereço da barbearia (fica salvo)" maxLength={300} />
      <button type="button" className="mini" onClick={useMyLocation}>Usar minha localização</button>
      <button className="mini on" disabled={!address.trim() || working}>Enviar</button>
      <button type="button" className="pn-icon-btn sm" aria-label="Fechar" onClick={() => setLocating(false)}><Icon name="x" /></button>
    </form>}
    {rec ? <div className="pn-compose recording">
      <button type="button" className="pn-icon-btn" aria-label="Cancelar gravação" onClick={() => stopRecording(true)}><Icon name="x" size={18} /></button>
      <span className="pn-rec"><i /> Gravando {clock(rec.secs)}</span>
      <span className="pn-wave" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ animationDelay: `${i * 70}ms` }} />)}</span>
      <button type="button" className="pn-send" aria-label="Enviar áudio" onClick={() => stopRecording(false)}><Icon name="send" size={18} /></button>
    </div> : <form className="pn-compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <button type="button" className={"pn-tool" + (menu === "emoji" ? " on" : "")} aria-label="Emojis" onClick={() => setMenu(menu === "emoji" ? null : "emoji")}><Icon name="smile" size={20} /></button>
      <button type="button" className={"pn-tool" + (menu === "attach" ? " on" : "")} aria-label="Anexar" onClick={() => setMenu(menu === "attach" ? null : "attach")}><Icon name="clip" size={20} /></button>
      <textarea ref={box} id="chat-body" rows={1} maxLength={1000} value={text} placeholder="Mensagem"
        onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`; }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        onPaste={(e) => { const f = e.clipboardData.files[0]; if (f) { e.preventDefault(); setFile(f); } }} />
      {canSend || working
        ? <button className="pn-send" aria-label="Enviar" disabled={working}>{working ? <span className="pn-spin" /> : <Icon name="send" size={18} />}</button>
        : <button type="button" className="pn-send" aria-label="Gravar áudio" onClick={startRecording}><Icon name="mic" size={20} /></button>}
    </form>}
  </div>;
}

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------
function Clientes({ data, busy, act, now, openChat }: Props) {
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const closeAdding = useCallback(() => setAdding(false), []);
  const shown = data.clients.filter((c) => (c.name + c.phone).toLowerCase().includes(query.toLowerCase()));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const ok = await act({ action: "novo_cliente", name: field(e, "name"), phone: field(e, "phone"), birthday: field(e, "birthday"), consent: new FormData(form).get("consent") === "on" }, "Cliente cadastrado.");
    if (ok) setAdding(false);
  }
  return <>
    <Head eyebrow={`${data.clients.length} clientes`} title="Clientes">
      <label className="pn-search inline"><Icon name="search" /><input id="client-search" placeholder="Buscar por nome ou telefone" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <button type="button" className="cta" onClick={() => setAdding(true)}><Icon name="plus" /> Novo cliente</button>
    </Head>
    <div className="pn-clients">
      {shown.map((c) => {
        const ok = canContact(c);
        const due = c.returnDueAt ? Date.parse(c.returnDueAt) : null;
        return <article key={c.id} className="pn-card pn-client glow">
          <div className="pn-client-top"><span className="avatar">{initials(c.name)}</span><div><b>{c.name}</b><small>{phoneView(c.phone)}</small></div>
            <span className={"tag " + (c.optedOutAt ? "cancelado" : ok ? "confirmado" : "faltou")}>{c.optedOutAt ? "Saiu da lista" : ok ? "WhatsApp ativo" : "Sem autorização"}</span></div>
          <div className="pn-stats">
            <span><b>{c.visits}</b><small>visitas</small></span>
            <span><b>{c.intervalDays ? `${c.intervalDays}d` : "—"}</b><small>ritmo</small></span>
            <span><b>{c.lastVisit ? shortDate(c.lastVisit) : "—"}</b><small>última</small></span>
          </div>
          <p className="pn-client-note">
            {due ? (due <= now ? "Passou do ritmo: convite de retorno enviado." : `Convite de retorno em ${shortDate(c.returnDueAt!)}.`) : "Ainda sem ritmo de retorno (precisa de 2 visitas)."}
            {c.birthday && ` Aniversário ${c.birthday.slice(8, 10)}/${c.birthday.slice(5, 7)}.`}
          </p>
          <div className="pn-actions">
            <button type="button" className="mini" onClick={() => openChat(c.id)}><Icon name="chat" /> Conversar</button>
            <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "autorizacao_cliente", clientId: c.id, consent: !ok }, ok ? "Autorização removida." : "Autorização registrada.")}>{ok ? "Remover autorização" : "Registrar autorização"}</button>
          </div>
        </article>;
      })}
      {!shown.length && <p className="pn-muted">Nenhum cliente encontrado.</p>}
    </div>
    {adding && <Drawer title="Novo cliente" onClose={closeAdding}>
      <form className="pn-form" onSubmit={submit}>
        <label>Nome<input id="nc-name" name="name" required maxLength={120} /></label>
        <label>WhatsApp com DDD<input id="nc-phone" name="phone" required inputMode="tel" placeholder="(11) 99999-9999" /></label>
        <label>Data de nascimento (opcional)<input id="nc-birthday" type="date" name="birthday" /></label>
        <label className="pn-check"><input id="nc-consent" type="checkbox" name="consent" defaultChecked /> O cliente autorizou receber mensagens da barbearia pelo WhatsApp</label>
        <button className="cta" disabled={busy}>Cadastrar cliente</button>
      </form>
    </Drawer>}
  </>;
}

// ---------------------------------------------------------------------------
// Campanhas
// ---------------------------------------------------------------------------
function Campanhas({ data, busy, act, now }: Props) {
  const [segment, setSegment] = useState<Segment>("inativos");
  const [message, setMessage] = useState("Oi, {nome}! Essa semana o corte + barba sai por R$ 65 na {barbearia}. Quer garantir seu horário?");
  const [name, setName] = useState("Promoção da semana");
  const reach = useMemo(() => segmentClients(segment, data.clients, data.appointments as unknown as EngineAppointment[], new Date(now), TZ).filter(canContact), [segment, data, now]);
  const sample = reach[0]?.name ?? "Cliente";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await act({ action: "nova_campanha", name, message, segment }, `Campanha enviada para ${reach.length} cliente${reach.length === 1 ? "" : "s"}.`);
  }
  return <>
    <Head eyebrow="Pelo WhatsApp" title="Campanhas" />
    <div className="pn-grid2">
      <section className="pn-card glow">
        <form className="pn-form" onSubmit={submit}>
          <label>Nome da campanha<input id="cp-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
          <label>Para quem
            <select id="cp-segment" value={segment} onChange={(e) => setSegment(e.target.value as Segment)}>{SEGMENTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select>
          </label>
          <label>Mensagem<textarea id="cp-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={600} /></label>
          <p className="pn-muted small">Use {"{nome}"} e {"{barbearia}"}. Só recebe quem autorizou, e cada cliente recebe a campanha uma vez.</p>
          <button className="cta" disabled={busy || !reach.length}>Enviar para {reach.length} cliente{reach.length === 1 ? "" : "s"}</button>
        </form>
      </section>
      <section className="pn-card glow pn-preview">
        <small>Prévia no WhatsApp de {firstName(sample)}</small>
        <div className="pn-phone">
          <div className="pn-phone-top"><span className="avatar sm">{initials(data.shop!.name)}</span><b>{data.shop!.name}</b></div>
          <p className="msg crm">{render(message, { nome: firstName(sample), barbearia: data.shop!.name })}<time>agora ✓✓</time></p>
        </div>
        <div className="pn-reach">{reach.slice(0, 8).map((c) => <span key={c.id} className="avatar sm" title={c.name}>{initials(c.name)}</span>)}{reach.length > 8 && <span className="pn-more">+{reach.length - 8}</span>}</div>
      </section>
    </div>
    <section className="pn-card glow">
      <div className="pn-card-head"><div><small>Histórico</small><strong>Campanhas enviadas</strong></div></div>
      <ul className="pn-next">
        {data.campaigns.map((c) => {
          const replies = data.messages.filter((m) => m.campaignId === c.id && m.reply).length;
          return <li key={c.id}><span className="avatar sm"><Icon name="megaphone" /></span><div><b>{c.name}</b><small>{SEGMENTS.find((s) => s.value === c.segment)?.label} · {c.sentAt ? `${shortDate(c.sentAt)} ${hhmm(c.sentAt)}` : "—"}</small></div><span className="tag confirmado">{c.recipients} enviadas{replies ? ` · ${replies} resposta${replies > 1 ? "s" : ""}` : ""}</span></li>;
        })}
        {!data.campaigns.length && <li className="pn-muted">Nenhuma campanha ainda.</li>}
      </ul>
    </section>
  </>;
}

// ---------------------------------------------------------------------------
// Automações
// ---------------------------------------------------------------------------
function Automacoes({ data, busy, act }: Props) {
  const [form, setForm] = useState(data.settings);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm((f) => ({ ...f, [key]: value }));
  const sample = { nome: "Caio", barbearia: data.shop!.name, horario: "15:30", servico: "Corte + barba", profissional: "Lucas", desconto: form.birthdayDiscount };
  const sent = (k: string) => data.messages.filter((m) => m.kind === k).length;
  const changed = JSON.stringify(form) !== JSON.stringify(data.settings);
  return <form onSubmit={(e) => { e.preventDefault(); act({ action: "salvar_config", ...form }, "Automações salvas."); }}>
    <Head eyebrow="CRM" title="Automações">
      <button className="cta" disabled={busy || !changed}>{changed ? "Salvar alterações" : "Tudo salvo"}</button>
    </Head>
    <div className="pn-rules">
      <Rule n="01" trigger={`${form.reminderMinutes} min antes do horário`} title="Confirmação de horário" on={form.reminderEnabled} toggle={(v) => set("reminderEnabled", v)} sent={sent("lembrete")}
        preview={render(form.reminderTemplate, sample)}>
        <label>Minutos antes<input id="au-rem-min" type="number" min={5} max={240} value={form.reminderMinutes} onChange={(e) => set("reminderMinutes", Number(e.target.value))} /></label>
        <label>Mensagem<textarea id="au-rem-text" rows={3} value={form.reminderTemplate} onChange={(e) => set("reminderTemplate", e.target.value)} /></label>
      </Rule>
      <Rule n="02" trigger={`${form.returnGraceDays} dias depois do retorno esperado`} title="Convite para voltar" on={form.returnEnabled} toggle={(v) => set("returnEnabled", v)} sent={sent("retorno")}
        preview={render(form.returnTemplate, sample)}>
        <div className="pn-pair">
          <label>Dias de carência<input id="au-ret-days" type="number" min={0} max={30} value={form.returnGraceDays} onChange={(e) => set("returnGraceDays", Number(e.target.value))} /></label>
          <label>Visitas para calcular<input id="au-ret-visits" type="number" min={2} max={10} value={form.returnMinVisits} onChange={(e) => set("returnMinVisits", Number(e.target.value))} /></label>
        </div>
        <label>Mensagem<textarea id="au-ret-text" rows={3} value={form.returnTemplate} onChange={(e) => set("returnTemplate", e.target.value)} /></label>
      </Rule>
      <Rule n="03" trigger="No aniversário, a partir das 9h" title="Parabéns com desconto" on={form.birthdayEnabled} toggle={(v) => set("birthdayEnabled", v)} sent={sent("aniversario")}
        preview={render(form.birthdayTemplate, sample)}>
        <label>Desconto<input id="au-bday-disc" value={form.birthdayDiscount} maxLength={40} onChange={(e) => set("birthdayDiscount", e.target.value)} /></label>
        <label>Mensagem<textarea id="au-bday-text" rows={3} value={form.birthdayTemplate} onChange={(e) => set("birthdayTemplate", e.target.value)} /></label>
      </Rule>
    </div>
    <p className="pn-muted small">Palavras que viram dados do cliente: {"{nome}"}, {"{barbearia}"}, {"{horario}"}, {"{servico}"}, {"{profissional}"} e {"{desconto}"}. Só recebe quem autorizou.</p>
  </form>;
}

function Rule({ n, trigger, title, on, toggle, sent, preview, children }: { n: string; trigger: string; title: string; on: boolean; toggle: (v: boolean) => void; sent: number; preview: string; children: ReactNode }) {
  return <section className={"pn-card pn-rule glow" + (on ? "" : " off")}>
    <div className="pn-rule-head">
      <span className="crm-number">{n}</span>
      <div><small>{trigger.toUpperCase()}</small><h2>{title}</h2></div>
      <label className="pn-switch"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /><i /><span>{on ? "Ligado" : "Desligado"}</span></label>
    </div>
    <div className="pn-rule-body">
      <div className="pn-form">{children}</div>
      <div className="pn-rule-preview"><small>Prévia · {sent} enviada{sent === 1 ? "" : "s"}</small><p className="msg crm">{preview}<time>✓✓</time></p></div>
    </div>
  </section>;
}

// ---------------------------------------------------------------------------
// Serviços e equipe
// ---------------------------------------------------------------------------
function Cadastros({ data, busy, act }: Props) {
  const services = current(data.services);
  const team = current(data.professionals);
  const oldServices = data.services.filter((x) => x.removedAt);
  const oldTeam = data.professionals.filter((x) => x.removedAt);
  const [confirm, setConfirm] = useState<string | null>(null);
  return <>
    <Head eyebrow="Cadastros" title="Serviços e equipe" />
    <div className="pn-grid2">
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>{services.length} serviços</small><strong>Serviços</strong></div></div>
        <ul className="pn-services">{services.map((s) => <li key={s.id}><span className="pn-kpi-icon"><Icon name="scissors" /></span><div><b>{s.name}</b><small>{s.durationMin} min · {priceLabel(s.priceCents)}</small></div>
          {confirm === s.id
            ? <span className="pn-actions"><button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "remover_servico", serviceId: s.id }, `${s.name} removido.`)) setConfirm(null); }}>Remover</button><button type="button" className="mini" onClick={() => setConfirm(null)}>Não</button></span>
            : <button type="button" className="pn-icon-btn sm" aria-label={`Remover ${s.name}`} title="Remover serviço" onClick={() => setConfirm(s.id)}><Icon name="x" /></button>}
        </li>)}</ul>
        {oldServices.length > 0 && <details className="pn-old"><summary>{oldServices.length} fora do cardápio</summary>
          <ul className="pn-services">{oldServices.map((s) => <li key={s.id}><div><b>{s.name}</b><small>Não aparece mais nas marcações</small></div><button type="button" className="mini" disabled={busy} onClick={() => act({ action: "reativar_servico", serviceId: s.id }, `${s.name} voltou ao cardápio.`)}>Reativar</button></li>)}</ul>
        </details>}
        <form className="pn-form pn-inline-form" onSubmit={async (e) => {
          e.preventDefault(); const form = e.currentTarget;
          const price = toCents(field(e, "price"));
          if (Number.isNaN(price)) return;
          if (await act({ action: "novo_servico", name: field(e, "name"), durationMin: Number(field(e, "duration")), priceCents: price ?? 0 }, "Serviço cadastrado.")) form.reset();
        }}>
          <label>Novo serviço<input id="sv-name" name="name" required maxLength={80} placeholder="Ex.: Selagem, nevou, sobrancelha" /></label>
          <div className="pn-pair">
            <label>Duração (min)<input id="sv-duration" name="duration" type="number" min={5} max={480} defaultValue={30} required /></label>
            <label>Preço sugerido (opcional)<input id="sv-price" name="price" inputMode="decimal" placeholder="a combinar" pattern="[0-9.]*([,][0-9]{1,2})?" /></label>
          </div>
          <button className="cta" disabled={busy}><Icon name="plus" /> Adicionar serviço</button>
        </form>
      </section>
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>{team.length} barbeiros</small><strong>Equipe</strong></div></div>
        <ul className="pn-services">{team.map((p) => {
          const done = data.appointments.filter((a) => a.professionalId === p.id && a.status === "concluido").length;
          return <li key={p.id}><span className="avatar sm">{initials(p.name)}</span><div><b>{p.name}</b><small>{done} atendimentos concluídos</small></div>
            {confirm === p.id
              ? <span className="pn-actions"><button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "remover_profissional", professionalId: p.id }, `${p.name} saiu da equipe. O histórico continua.`)) setConfirm(null); }}>Remover</button><button type="button" className="mini" onClick={() => setConfirm(null)}>Não</button></span>
              : <button type="button" className="pn-icon-btn sm" aria-label={`Remover ${p.name} da equipe`} title="Remover da equipe" onClick={() => setConfirm(p.id)}><Icon name="x" /></button>}
          </li>;
        })}</ul>
        {oldTeam.length > 0 && <details className="pn-old"><summary>{oldTeam.length} ex-integrante{oldTeam.length > 1 ? "s" : ""}</summary>
          <ul className="pn-services">{oldTeam.map((p) => <li key={p.id}><span className="avatar sm">{initials(p.name)}</span><div><b>{p.name}</b><small>Histórico mantido</small></div><button type="button" className="mini" disabled={busy} onClick={() => act({ action: "reativar_profissional", professionalId: p.id }, `${p.name} voltou para a equipe.`)}>Reativar</button></li>)}</ul>
        </details>}
        <form className="pn-form pn-inline-form" onSubmit={async (e) => {
          e.preventDefault(); const form = e.currentTarget;
          if (await act({ action: "novo_profissional", name: field(e, "name") }, "Barbeiro cadastrado.")) form.reset();
        }}>
          <label>Novo barbeiro<input id="pr-name" name="name" required maxLength={80} /></label>
          <button className="cta" disabled={busy}><Icon name="plus" /> Adicionar barbeiro</button>
        </form>
      </section>
    </div>
    <Reset busy={busy} act={act} />
  </>;
}

function Reset({ busy, act }: { busy: boolean; act: Act }) {
  const [sure, setSure] = useState(false);
  return <section className="pn-card pn-reset">
    <div><b>Recomeçar com o exemplo completo</b><small>Apaga clientes, agenda, conversas, campanhas, serviços e equipe desta barbearia e carrega o exemplo de novo. O nome da barbearia e as automações ficam.</small></div>
    {sure
      ? <div className="pn-actions"><button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "reiniciar_exemplo" }, "Exemplo completo carregado.")) setSure(false); }}>{busy ? "Carregando…" : "Sim, apagar tudo"}</button><button type="button" className="mini" onClick={() => setSure(false)}>Cancelar</button></div>
      : <button type="button" className="mini" onClick={() => setSure(true)}>Apagar tudo e carregar o exemplo</button>}
  </section>;
}
