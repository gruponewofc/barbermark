"use client";

import { appUrl, go } from "../entrar/nav";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormEvent, ReactNode } from "react";
import { Effects, Icon, type IconName } from "../effects";
import { canContact, render, segmentClients, TRIGGERS, type Appointment as EngineAppointment, type RuleTrigger, type Segment } from "../../lib/crm/engine";
import { coverage, planLimit, planUsage, subStatus, PAYMENT_LABEL, ROLE_LABEL, type PaymentMethod, type Role } from "../../lib/crm/access";
import { chargeStatus, METHOD_TO_CASH, PAY_METHOD_LABEL, type PayMethod } from "../../lib/crm/billing";
import { at as atTime, DEFAULT_HOURS, dayOffRange, openSlots, parseHours, slotProblem, waitlistMatches, WEEKDAYS, workWindow, type Block, type WeekHours } from "../../lib/crm/schedule";
import "../motion.css";
import "./painel.css";
import { Aparencia, BrandLogo } from "./tema";
import { applyTheme } from "../../lib/theme";

// ---------------------------------------------------------------------------
// Tipos que a API (/api/painel) devolve
// ---------------------------------------------------------------------------
type Settings = {
  reminderEnabled: boolean; reminderMinutes: number; reminderTemplate: string;
  returnEnabled: boolean; returnGraceDays: number; returnMinVisits: number; returnTemplate: string;
  birthdayEnabled: boolean; birthdayDiscount: string; birthdayTemplate: string;
  billingEnabled?: boolean; billingDaysBefore?: number; billingProvider?: string;
};
type Client = {
  id: string; name: string; phone: string; birthday: string | null; consent: boolean; optedOutAt: string | null;
  visits: number; lastVisit: string | null; intervalDays: number | null; returnDueAt: string | null; email?: string | null; cpf?: string | null;
};
type Service = { id: string; name: string; durationMin: number; priceCents: number; removedAt?: string | null };
type Professional = { id: string; name: string; removedAt?: string | null; commissionPct?: number; email?: string | null; workHours?: string | null; userId?: string | null };
const current = <T extends { removedAt?: string | null }>(rows: T[]) => rows.filter((r) => !r.removedAt);
type Appointment = {
  id: string; clientId: string; startsAt: string; status: string; serviceId: string; professionalId: string;
  serviceName: string; professionalName: string; durationMin: number; priceCents: number; priceSet: boolean;
  paymentMethod?: string | null; subscriptionId?: string | null; referencePhoto?: string | null; busy?: boolean;
};
type Message = {
  id: string; clientId: string; kind: string; body: string; channel: string; sentAt: string;
  reply: string | null; replyText: string | null; repliedAt: string | null; appointmentId: string | null; campaignId: string | null;
  attachment?: string | null; ruleId?: string | null; status?: string; deliveryError?: string | null;
};
type WaConnection = { provider: string; instanceId: string; status: string; phone: string | null; lastError: string | null; connectedAt: string | null } | null;
/** Tique do WhatsApp: relógio enquanto está na fila, alerta se falhou. */
const tick = (m: Message) => m.status === "pendente" ? " 🕓" : m.status === "erro" ? " ⚠️" : " ✓✓";
type Attachment =
  | { type: "image" | "video" | "audio" | "document"; url: string; name: string; size: number; mime: string; duration?: number }
  | { type: "location"; label: string; lat?: number; lng?: number };
const parseAttachment = (raw?: string | null): Attachment | null => { if (!raw) return null; try { return JSON.parse(raw) as Attachment; } catch { return null; } };
type Campaign = { id: string; name: string; segment: string; message: string; sentAt: string | null; recipients: number };
type Plan = {
  id: string; name: string; description?: string | null; priceCents: number; serviceIds: string[]; quantity: number | null; discountPct: number; removedAt?: string | null;
  limits?: Record<string, number | null> | null; perks?: string[];
};
/** O que tem no plano, item por item (ex.: "4 cortes por mês", "Barba à vontade"). */
function planItems(p: Plan, services: Service[]) {
  return p.serviceIds.map((id) => ({ id, name: services.find((s) => s.id === id)?.name ?? "", limit: planLimit(p, id) })).filter((x) => x.name);
}
const perService = (p: Plan) => !!p.limits && Object.keys(p.limits).length > 0;
function PlanIncludes({ plan, services }: { plan: Plan; services: Service[] }) {
  const items = planItems(plan, services);
  return <ul>
    {perService(plan) || items.length === 1
      ? items.map((x) => <li key={x.id}><Icon name="check" /> <span>{x.limit === null ? <><b>{x.name}</b> à vontade</> : <><b>{x.limit}×</b> {x.name} por mês</>}</span></li>)
      : items.length > 0 && <li><Icon name="check" /> {plan.quantity === null ? "À vontade" : `${plan.quantity} por mês`}: {items.map((x) => x.name).join(", ")}</li>}
    {(plan.perks ?? []).map((t, i) => <li key={"p" + i}><Icon name="check" /> {t}</li>)}
    {plan.discountPct > 0 && <li><Icon name="check" /> {plan.discountPct}% de desconto nos outros serviços</li>}
  </ul>;
}
/** Uso do mês: "Corte 2/4 · Barba 1/2" quando cada serviço tem sua quantidade. */
function usageText(sub: Sub, plan: Plan | undefined, services: Service[], appointments: Appointment[]) {
  if (!plan) return `usou ${planUsage(sub, appointments)} no mês`;
  if (!perService(plan)) { const used = planUsage(sub, appointments); return `usou ${used}${plan.quantity ? ` de ${plan.quantity}` : ""} no mês`; }
  return planItems(plan, services).map((x) => `${x.name} ${planUsage(sub, appointments, x.id)}${x.limit === null ? "" : `/${x.limit}`}`).join(" · ");
}
type Sub = { id: string; clientId: string; planId: string; planName: string; startedAt: string; renewsAt: string; lastPaidAt: string | null; status: string;
  payMode?: string; gatewaySubId?: string | null; payUrl?: string | null };
type RuleRow = { id: string; name: string; trigger: RuleTrigger; offset: number; serviceId: string | null; professionalId: string | null; message: string; enabled: boolean };
type Member = { id: string; name: string; email: string; role: string; userId?: string | null };
type Wait = { id: string; clientId: string; serviceId: string; professionalId: string | null; day: string; fromTime: string; toTime: string; status: string };
type Product = { id: string; name: string; priceCents: number; costCents: number; stock: number; minStock: number; removedAt?: string | null };
type Move = { id: string; productId: string; kind: string; qty: number; unitCents: number; costCents: number; clientId: string | null; appointmentId: string | null; professionalId: string | null; paymentMethod: string | null; at: string };
type Charge = { id: string; clientId: string; subscriptionId: string | null; amountCents: number; description: string; status: string; dueAt: string; paidAt: string | null; provider: string; pixCode: string | null; payUrl: string | null; createdAt: string; method?: string | null };
type Gateway = { provider: string; env: string; webhookOk: boolean; lastError: string | null; keyEnd: string } | null;
const COUNTER: PayMethod[] = ["pix_balcao", "dinheiro", "cartao_maquininha"];
type Viewer = { role: Role; professionalId?: string | null; clientId?: string | null };
type Dashboard = {
  shop: { id: string; name: string; timezone: string; themeColor?: string | null } | null;
  settings: Settings; clients: Client[]; services: Service[]; professionals: Professional[];
  appointments: Appointment[]; messages: Message[]; campaigns: Campaign[];
  plans: Plan[]; subscriptions: Sub[]; rules: RuleRow[]; members: Member[];
  blocks: Block[]; waitlist: Wait[]; products: Product[]; stockMoves: Move[]; charges: Charge[];
  viewer: Viewer; realRole: Role; whatsapp?: WaConnection; waServer?: boolean; gateway?: Gateway; cardEnabled?: boolean;
  slug?: string | null; me?: { name: string; email: string; viaChatGPT?: boolean } | null; blocked?: boolean; admin?: boolean;
  support?: { shopName: string; blocked: boolean } | null;
};
type Act = (payload: Record<string, unknown>, success?: string) => Promise<Dashboard | false>;
type View = "inicio" | "agenda" | "conversas" | "clientes" | "campanhas" | "automacoes" | "planos" | "produtos" | "financeiro" | "cadastros" | "whatsapp" | "config";

const VIEWS: { id: View; label: string; short: string; icon: IconName; roles: Role[] }[] = [
  { id: "inicio", label: "Início", short: "Início", icon: "home", roles: ["dono", "recepcao", "barbeiro"] },
  { id: "agenda", label: "Agenda", short: "Agenda", icon: "calendar", roles: ["dono", "recepcao", "barbeiro"] },
  { id: "whatsapp", label: "Conectar WhatsApp", short: "WhatsApp", icon: "phone", roles: ["dono"] },
  { id: "conversas", label: "Conversas", short: "Conversas", icon: "chat", roles: ["dono", "recepcao"] },
  { id: "clientes", label: "Clientes", short: "Clientes", icon: "users", roles: ["dono", "recepcao"] },
  { id: "campanhas", label: "Campanhas", short: "Promoções", icon: "megaphone", roles: ["dono", "recepcao"] },
  { id: "automacoes", label: "Automações", short: "Robôs", icon: "bolt", roles: ["dono"] },
  { id: "planos", label: "Planos e cobranças", short: "Planos", icon: "card", roles: ["dono", "recepcao"] },
  { id: "produtos", label: "Produtos e estoque", short: "Estoque", icon: "box", roles: ["dono", "recepcao"] },
  { id: "financeiro", label: "Financeiro", short: "Caixa", icon: "money", roles: ["dono"] },
  { id: "cadastros", label: "Serviços e equipe", short: "Equipe", icon: "scissors", roles: ["dono"] },
  { id: "config", label: "Configurações", short: "Ajustes", icon: "sliders", roles: ["dono"] },
];

const KIND_LABEL: Record<string, string> = { lembrete: "Lembrete", retorno: "Retorno", aniversario: "Aniversário", campanha: "Campanha", manual: "Mensagem", automacao: "Automação", cliente: "Cliente", espera: "Lista de espera", cobranca: "Cobrança" };
const STATUS_LABEL: Record<string, string> = { agendado: "Agendado", confirmado: "Confirmado", concluido: "Concluído", cancelado: "Cancelado", faltou: "Faltou" };
const REPLY_DEFAULT: Record<string, string> = { confirmar: "Sim, confirmado", cancelar: "Não vou conseguir ir", parar: "Parar" };
const SEGMENTS: { value: Segment; label: string }[] = [
  { value: "todos", label: "Todos os clientes" },
  { value: "inativos", label: "Inativos (mais de 30 dias sem vir)" },
  { value: "frequentes", label: "Frequentes (3+ visitas em 90 dias)" },
  { value: "aniversariantes_mes", label: "Aniversariantes do mês" },
  { value: "assinantes", label: "Assinantes de plano" },
  { value: "sem_plano", label: "Quem ainda não tem plano" },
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
  // Cor da barbearia em todo o painel (e no app do cliente).
  const themeColor = data?.shop?.themeColor ?? null;
  useEffect(() => { applyTheme(themeColor); }, [themeColor]);
  const [now, setNow] = useState(0);
  const [chatWith, setChatWith] = useState<string | null>(null);
  // "Ver como": o dono confere o painel de cada área.
  const [como, setComo] = useState<{ role: Role; id: string | null }>({ role: "dono", id: null });
  const comoRef = useRef(como);
  const [roster, setRoster] = useState<Roster>({ pros: [], clients: [] });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const count = useRef(-1);

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad, key: Math.random() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3800);
  }, []);

  const accept = useCallback((body: Dashboard, quiet = false) => {
    if (body.viewer?.role === "dono") {
      setRoster({
        pros: body.professionals.filter((p) => !p.removedAt).map((p) => ({ id: p.id, name: p.name })),
        // Assinantes e quem tem conversa aparecem primeiro: dá pra testar mais coisas com eles.
        clients: [...body.clients].sort((a, b) => Number(body.subscriptions.some((x) => x.clientId === b.id)) - Number(body.subscriptions.some((x) => x.clientId === a.id)) || a.name.localeCompare(b.name, "pt-BR")).slice(0, 60).map((c) => ({ id: c.id, name: c.name })),
      });
    }
    const fresh = count.current >= 0 ? (body.messages?.length ?? 0) - count.current : 0;
    count.current = body.messages?.length ?? 0;
    setData(body);
    setNow(Date.now());
    return quiet ? 0 : fresh;
  }, []);

  const load = useCallback(async () => {
    const c = comoRef.current;
    const res = await fetch("/api/painel" + (c.role !== "dono" ? `?como=${c.role}&comoId=${encodeURIComponent(c.id ?? "")}` : ""), { cache: "no-store" });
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
      const c = comoRef.current;
      const res = await fetch("/api/painel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.role !== "dono" ? { ...payload, _como: c.role, _comoId: c.id } : payload) });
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
  const switchTo = (next: { role: Role; id: string | null }) => {
    comoRef.current = next; count.current = -1;
    setComo(next); setView("inicio"); setChatWith(null);
    load();
  };

  if (status === "carregando") return <Shell><div className="pn-loading"><span className="live-dot" /> Carregando o painel…</div></Shell>;
  if (status === "login") {
    return <Shell><section className="pn-card pn-narrow glow">
      <span className="eyebrow">Painel da barbearia</span>
      <h1>Entre para abrir sua agenda e o CRM.</h1>
      <Link className="cta" href="/entrar">Entrar</Link>
    </section></Shell>;
  }
  if (status === "erro" || !data) return <Shell><p className="pn-alert">{error}</p></Shell>;

  if (!data.shop) {
    return <Shell><section className="pn-card pn-narrow glow">
      {data.admin ? <>
        <span className="eyebrow">Equipe Barbermark</span>
        <h1>Você é administrador da Barbermark.</h1>
        <p className="pn-sub">As barbearias, os acessos dos donos e os bloqueios ficam no Painel Barbermark.</p>
        <Link className="cta" href="/admin">Abrir o Painel Barbermark</Link>
      </> : data.blocked ? <>
        <span className="eyebrow">Acesso suspenso</span>
        <h1>O acesso desta barbearia está suspenso.</h1>
        <p className="pn-sub">Fale com a Barbermark pelo WhatsApp para regularizar e liberar o painel de novo. Seus dados continuam guardados.</p>
      </> : <>
        <span className="eyebrow">Sem barbearia</span>
        <h1>Sua conta ainda não está ligada a uma barbearia.</h1>
        <p className="pn-sub">Se você é da equipe, peça para o dono mandar o link de acesso. Se você é dono, fale com a Barbermark para liberar a sua barbearia.</p>
      </>}
      <Logout />
    </section><Toast toast={toast} /></Shell>;
  }

  const props = { data, busy, act, now, openChat, setView, say };
  const role = data.viewer?.role ?? "dono";
  const viewAs = data.realRole === "dono" ? <>{data.support && <SupportBar support={data.support} />}<ViewAs roster={roster} como={como} onChange={switchTo} /></> : null;
  if (role === "cliente") return <Shell>{viewAs}<ClientApp {...props} showLogout={!viewAs} /><Toast toast={toast} /></Shell>;
  const views = VIEWS.filter((v) => v.roles.includes(role));
  const shown = views.some((v) => v.id === view) ? view : "inicio";
  const replies = data.messages.filter((m) => (m.reply && m.repliedAt && now - Date.parse(m.repliedAt) < DAY) || (m.kind === "cliente" && now - Date.parse(m.sentAt) < DAY)).length;
  const me = role === "barbeiro" ? data.professionals.find((p) => p.id === data.viewer.professionalId) : null;
  // Recepção: mostra o nome de quem entrou (o dono vê o nome da barbearia).
  const who = role === "recepcao" && data.realRole === "recepcao" && data.me ? data.me.name : null;

  return <Shell>
    {viewAs}
    <div className={"pn-app" + (viewAs ? " with-viewas" : "")}>
      <aside className="pn-side">
        <Link href="/" className="pn-logo"><BrandLogo width={138} /></Link>
        <div className="pn-shop"><span className="avatar">{initials(me?.name ?? who ?? data.shop.name)}</span><div><b>{me ? me.name : who ?? data.shop.name}</b><small><i className="live-dot" /> {role === "dono" ? (data.whatsapp?.status === "conectado" ? (data.whatsapp.provider === "simulado" ? "WhatsApp (simulação)" : "WhatsApp conectado") : "WhatsApp: modo de teste") : `Área: ${ROLE_LABEL[role]}`}</small></div></div>
        <nav aria-label="Seções do painel">
          {views.map((v) => <button key={v.id} type="button" className={shown === v.id ? "on" : ""} aria-current={shown === v.id ? "page" : undefined} onClick={() => setView(v.id)}>
            <Icon name={v.icon} size={18} /><span className="long">{v.label}</span><span className="short">{v.short}</span>{v.id === "conversas" && replies > 0 && <em>{replies}</em>}
          </button>)}
        </nav>
        {role !== "barbeiro" && <button type="button" className="pn-run" disabled={busy} onClick={() => act({ action: "rodar_crm" }, "CRM verificado.")}><Icon name="bolt" /> Rodar CRM agora</button>}
        <Logout />
        <p className="pn-sim">{data.whatsapp?.status === "conectado" && data.whatsapp.provider !== "simulado" ? "As mensagens saem pelo WhatsApp da barbearia e as respostas chegam em Conversas." : "Modo de teste: as mensagens aparecem aqui como se fossem pelo WhatsApp. Conecte o número em “Conectar WhatsApp”."}</p>
      </aside>
      <main className={"pn-main" + (shown === "conversas" ? " fixed" : "")} key={shown + role}>
        {role === "dono" && data.clients.length === 0 && <Empty busy={busy} act={act} />}
        {shown === "inicio" && (role === "barbeiro" ? <BarberHome {...props} /> : <Inicio {...props} />)}
        {shown === "agenda" && <Agenda {...props} />}
        {shown === "conversas" && <Conversas {...props} chatWith={chatWith} setChatWith={setChatWith} />}
        {shown === "clientes" && <Clientes {...props} />}
        {shown === "campanhas" && <Campanhas {...props} />}
        {shown === "automacoes" && <Automacoes key={JSON.stringify(data.settings)} {...props} />}
        {shown === "planos" && <Planos {...props} />}
        {shown === "produtos" && <Produtos {...props} />}
        {shown === "financeiro" && <Financeiro {...props} />}
        {shown === "cadastros" && <Cadastros {...props} />}
        {shown === "whatsapp" && <WhatsApp {...props} />}
        {shown === "config" && <Configuracoes {...props} />}
      </main>
    </div>
    {!viewAs && <div className="pn-logout-float m"><Logout /></div>}
    <Toast toast={toast} />
  </Shell>;
}

type Props = { data: Dashboard; busy: boolean; act: Act; now: number; openChat: (id: string) => void; setView: (v: View) => void; say: (text: string, bad?: boolean) => void };

/** Faixa do modo suporte (administrador da Barbermark dentro de uma barbearia). */
function SupportBar({ support }: { support: { shopName: string; blocked: boolean } }) {
  const [busy, setBusy] = useState(false);
  return <div className="pn-support" role="status">
    <span><Icon name="lock" /> <b>Modo suporte</b> · você está no painel da {support.shopName} como dono{support.blocked ? " (barbearia bloqueada)" : ""}</span>
    <button type="button" className="mini" disabled={busy} onClick={async () => {
      setBusy(true);
      await fetch("/api/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "sair_suporte" }) }).catch(() => null);
      go("/admin");
    }}><Icon name="right" /> Voltar ao Painel Barbermark</button>
  </div>;
}

function Logout() {
  const [busy, setBusy] = useState(false);
  return <button type="button" className="pn-logout" disabled={busy} onClick={async () => {
    setBusy(true);
    const res = await fetch("/api/auth/equipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "sair" }) }).catch(() => null);
    if (!res?.ok) { setBusy(false); return; }
    go("/entrar");
  }}><Icon name="lock" /> {busy ? "Saindo…" : "Sair"}</button>;
}

/** Gera o link de convite (7 dias) e oferece copiar ou mandar pelo WhatsApp. */
function InviteLink({ role, refId, name, email, linked, say, onAddEmail }: { role: "recepcao" | "barbeiro"; refId: string; name: string; email?: string | null; linked: boolean; say: Props["say"]; onAddEmail?: () => void }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  if (!email) return onAddEmail
    ? <button type="button" className="mini" onClick={onAddEmail}><Icon name="edit" /> Cadastrar e-mail para dar acesso</button>
    : <small className="pn-muted">Cadastre o e-mail para mandar o acesso</small>;
  const make = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/auth/convite", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, refId }) });
      const body = await res.json().catch(() => ({})) as { link?: string; error?: string };
      if (!res.ok || !body.link) throw new Error(body.error ?? "Não deu para gerar o convite.");
      setLink(body.link);
    } catch (e) { say(e instanceof Error ? e.message : "Não deu para gerar o convite.", true); } finally { setBusy(false); }
  };
  if (!link) return <button type="button" className="mini" disabled={busy} onClick={make}><Icon name="lock" /> {busy ? "Gerando…" : linked ? "Novo link de acesso" : "Gerar link de acesso"}</button>;
  const text = `Oi, ${name.split(" ")[0]}! Esse é o seu acesso ao painel da barbearia. Abra o link e crie sua senha (vale por 7 dias): ${link}`;
  return <span className="pn-actions">
    <button type="button" className="mini" onClick={() => { navigator.clipboard?.writeText(link).then(() => say("Link copiado.")).catch(() => say("Copie o link: " + link)); }}><Icon name="copy" /> Copiar</button>
    <a className="mini" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Icon name="chat" /> Mandar no WhatsApp</a>
  </span>;
}

function AccessBadge({ linked }: { linked: boolean }) {
  return <em className={"pn-access" + (linked ? " on" : "")}>{linked ? "acesso ativo" : "sem acesso ainda"}</em>;
}

function ClientAppLink({ slug, say }: { slug: string; say: Props["say"] }) {
  const url = appUrl(`/b/${slug}`);
  const text = `Agora dá para marcar seu horário pelo nosso app, é só entrar com o seu WhatsApp: ${url}`;
  return <section className="pn-card glow">
    <div className="pn-card-head"><div><small>Para os clientes</small><strong>App da barbearia</strong></div></div>
    <p className="pn-muted small">O cliente abre esse link, digita o WhatsApp e recebe um código no WhatsApp da barbearia. Não precisa de senha. Coloque no Instagram, no balcão e na mensagem de boas-vindas.</p>
    <div className="pn-applink"><code>{url}</code>
      <span className="pn-actions">
        <button type="button" className="mini" onClick={() => { navigator.clipboard?.writeText(url).then(() => say("Link copiado.")).catch(() => say("Copie o link: " + url)); }}><Icon name="copy" /> Copiar</button>
        <a className="mini" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Icon name="chat" /> Divulgar</a>
        <Link className="mini" href={`/b/${slug}`}><Icon name="eye" /> Ver como o cliente entra</Link>
      </span>
    </div>
  </section>;
}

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
  const boss = data.viewer.role === "dono";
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
    <Alerts data={data} now={now} setView={setView} />
    <div className="pn-kpis">
      <Kpi icon="calendar" label="Atendimentos hoje" value={String(todays.filter((a) => a.status !== "faltou").length)} note={`${todays.filter((a) => a.status === "concluido").length} concluídos`} />
      {boss
        ? <Kpi icon="money" label="Faturamento previsto" value={money(revenue)} note={`${money(done)} já no caixa`} />
        : <Kpi icon="check" label="Confirmados hoje" value={String(todays.filter((a) => a.status === "confirmado").length)} note="pelo WhatsApp ou na recepção" />}
      <Kpi icon="clock" label="Ocupação da agenda" value={`${occupancy}%`} note={`${team.length} barbeiros na equipe`} meter={occupancy} />
      <Kpi icon="chat" label="Mensagens do CRM hoje" value={String(sentToday.length)} note={reminders ? `${Math.round((confirmed / reminders) * 100)}% confirmam pelo WhatsApp` : "Nenhum lembrete ainda"} />
    </div>
    <div className={boss ? "pn-grid2" : "pn-grid1"}>
      {boss && <section className="pn-card glow pn-chart-card">
        <div className="pn-card-head"><div><small>Faturamento · últimos 14 dias</small><strong>{money(total14)}</strong></div><span className="pn-pill">Atendimentos concluídos</span></div>
        <div className="pn-chart" role="img" aria-label="Faturamento por dia nos últimos 14 dias">
          {perDay.map((v, i) => <div key={days[i]} className={"pn-bar" + (i === 13 ? " today" : "")} title={`${shortDate(days[i] + "T12:00:00" + OFFSET)}: ${money(v)}`}>
            <i style={{ height: `${Math.max(3, (v / max) * 100)}%`, animationDelay: `${i * 35}ms` }} />
            <small>{i % 2 === 1 ? Number(days[i].slice(8)) : ""}</small>
          </div>)}
        </div>
      </section>}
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
  const cols = data.viewer.role === "barbeiro"
    ? data.professionals.filter((p) => p.id === data.viewer.professionalId)
    : data.professionals.filter((p) => !p.removedAt || list.some((a) => a.professionalId === p.id));
  const closeDraft = useCallback(() => setDraft(null), []);
  const closeOpen = useCallback(() => setOpen(null), []);
  const [blocking, setBlocking] = useState(false);
  const [openBlock, setOpenBlock] = useState<Block | null>(null);
  const [waiting, setWaiting] = useState(false);
  const staff = data.viewer.role === "dono" || data.viewer.role === "recepcao";
  // Pedaços do dia fora do expediente, folga e bloqueios, em minutos, para desenhar na coluna.
  const dayStart = atTime(day, "00:00");
  const span = (fromMin: number, toMin: number) => ({ top: (Math.max(fromMin, DAY_START) - DAY_START) / 60 * HOUR_PX, height: Math.max(0, (Math.min(toMin, DAY_END) - Math.max(fromMin, DAY_START)) / 60 * HOUR_PX) });
  const blocksOf = (pid: string) => (data.blocks ?? []).filter((b) => b.professionalId === pid && Date.parse(b.startsAt) < dayStart + DAY && Date.parse(b.endsAt) > dayStart);

  function pickSlot(e: React.MouseEvent<HTMLDivElement>, professionalId: string) {
    if ((e.target as HTMLElement).closest(".pn-appt, .pn-block")) return;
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
      <button type="button" className="mini" onClick={() => setBlocking(true)}><Icon name="lock" /> Bloquear horário</button>
      {staff && <button type="button" className="mini" onClick={() => setWaiting(true)}><Icon name="list" /> Lista de espera</button>}
      <button type="button" className="cta" onClick={() => setDraft({ professionalId: data.viewer.professionalId ?? current(data.professionals)[0]?.id ?? "", time: "10:00" })}><Icon name="plus" /> Novo horário</button>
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
          {cols.map((p) => {
            const win = workWindow(parseHours(p.workHours), day, data.blocks ?? [], p.id);
            return <div key={p.id} className="pn-col" onClick={(e) => pickSlot(e, p.id)}>
            {!win ? <div className="pn-off full" style={span(DAY_START, DAY_END)}><span>{blocksOf(p.id).some((b) => b.kind === "folga") ? blocksOf(p.id).find((b) => b.kind === "folga")!.reason || "Folga" : "Não trabalha neste dia"}</span></div> : <>
              {win[0] > DAY_START && <div className="pn-off" style={span(DAY_START, win[0])} />}
              {win[1] < DAY_END && <div className="pn-off" style={span(win[1], DAY_END)} />}
              {blocksOf(p.id).filter((b) => b.kind !== "folga").map((b) => {
                const from = Math.max(0, (Date.parse(b.startsAt) - dayStart) / 60_000), to = Math.min(24 * 60, (Date.parse(b.endsAt) - dayStart) / 60_000);
                return <button type="button" key={b.id} className="pn-block" style={span(from, to)} onClick={() => setOpenBlock(b)}><Icon name="lock" /> {b.reason || "Bloqueado"}</button>;
              })}
            </>}
            {list.filter((a) => a.professionalId === p.id).map((a) => {
              const top = (minutesOfDay(a.startsAt) - DAY_START) / 60 * HOUR_PX;
              const h = Math.max(26, a.durationMin / 60 * HOUR_PX - 4);
              if (top < 0 || top > (DAY_END - DAY_START) / 60 * HOUR_PX) return null;
              return <button type="button" key={a.id} className={`pn-appt ${a.status}` + (h < 44 ? " tiny" : "")} style={{ top, height: h }} onClick={() => setOpen(a)}>
                <b>{name(a.clientId)}</b><small>{hhmm(a.startsAt)} · {a.serviceName}</small>
              </button>;
            })}
          </div>;
          })}
          {day === today && nowMin >= DAY_START && nowMin <= DAY_END && <div className="pn-now" style={{ top: (nowMin - DAY_START) / 60 * HOUR_PX }}><span>{hhmm(new Date(now).toISOString())}</span></div>}
        </div>
      </div>
    </section>
    {staff && <Waitlist data={data} now={now} busy={busy} act={act} onAdd={() => setWaiting(true)} />}
    {draft && <NewBooking data={data} day={day} draft={draft} busy={busy} act={act} onClose={closeDraft} />}
    {blocking && <BlockForm data={data} day={day} busy={busy} act={act} onClose={() => setBlocking(false)} />}
    {waiting && <WaitForm data={data} day={day} busy={busy} act={act} onClose={() => setWaiting(false)} />}
    {openBlock && <Drawer title={openBlock.kind === "folga" ? "Folga" : "Horário bloqueado"} onClose={() => setOpenBlock(null)}>
      <div className="pn-detail">
        <dl>
          <dt>Barbeiro</dt><dd>{data.professionals.find((p) => p.id === openBlock.professionalId)?.name}</dd>
          <dt>Quando</dt><dd>{shortDate(openBlock.startsAt)} {hhmm(openBlock.startsAt)} até {shortDate(openBlock.endsAt)} {hhmm(openBlock.endsAt)}</dd>
          <dt>Motivo</dt><dd>{openBlock.reason || "—"}</dd>
        </dl>
        <button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "remover_bloqueio", blockId: openBlock.id }, "Horário liberado.")) setOpenBlock(null); }}>Liberar este horário</button>
      </div>
    </Drawer>}
    {open && <AppointmentDrawer appt={open} data={data} now={now} client={data.clients.find((c) => c.id === open.clientId)} busy={busy} act={act} openChat={openChat} onClose={closeOpen} />}
  </>;
}

function AppointmentDrawer({ appt, data, now, client, busy, act, openChat, onClose }: { appt: Appointment; data: Dashboard; now: number; client?: Client; busy: boolean; act: Act; openChat: (id: string) => void; onClose: () => void }) {
  const cov = coverage(appt.clientId, appt.serviceId, data.subscriptions, data.plans, data.appointments, now);
  const suggested = cov && !cov.covered && cov.discountPct && !appt.priceSet ? Math.round(appt.priceCents * (100 - cov.discountPct) / 100) : appt.priceCents;
  const [value, setValue] = useState(suggested > 0 ? (suggested / 100).toFixed(2).replace(".", ",") : "");
  const [method, setMethod] = useState<PaymentMethod>(cov?.covered ? "plano" : "pix");
  const cents = toCents(value);
  const bad = Number.isNaN(cents);
  const run = async (payload: Record<string, unknown>, msg: string) => { if (await act(payload, msg)) onClose(); };
  const name = client?.name ?? "Cliente";
  const photo = parseAttachment(appt.referencePhoto);
  const usePlan = method === "plano";
  const canChat = data.viewer.role === "dono" || data.viewer.role === "recepcao";
  const sold = (data.stockMoves ?? []).filter((m) => m.kind === "venda" && m.appointmentId === appt.id);
  const [selling, setSelling] = useState(false);
  if (selling) return <SellForm data={data} appointment={appt} busy={busy} act={act} onClose={() => setSelling(false)} />;
  return <Drawer title="Atendimento" onClose={onClose}>
    <div className="pn-detail">
      <div className="pn-detail-top"><span className="avatar">{initials(name)}</span><div><b>{name}</b><small>{phoneView(client?.phone ?? "")}</small></div><span className={`tag ${appt.status}`}>{STATUS_LABEL[appt.status]}</span></div>
      <dl>
        <dt>Quando</dt><dd>{longDay(dayKey(appt.startsAt))}, {hhmm(appt.startsAt)}</dd>
        <dt>Serviço</dt><dd>{appt.serviceName} · {appt.durationMin} min</dd>
        <dt>Barbeiro</dt><dd>{appt.professionalName}</dd>
        {cov && <><dt>Plano</dt><dd>{cov.plan.name} · {cov.covered || cov.plan.serviceIds.includes(appt.serviceId) ? (planLimit(cov.plan, appt.serviceId) === null ? "à vontade" : `restam ${cov.remaining} de ${planLimit(cov.plan, appt.serviceId)}`) : "serviço fora do plano"}{!cov.covered && cov.discountPct ? ` · ${cov.discountPct}% de desconto neste serviço` : ""}</dd></>}
        {appt.paymentMethod && <><dt>Pagamento</dt><dd>{PAYMENT_LABEL[appt.paymentMethod as PaymentMethod] ?? appt.paymentMethod}</dd></>}
      </dl>
      {photo && <div className="pn-ref"><small>Foto de referência que o cliente mandou</small><AttachmentView a={photo} /></div>}
      {(sold.length > 0 || (data.products ?? []).length > 0) && <div className="pn-sold">
        <small>Produtos neste atendimento</small>
        {sold.map((m) => <span key={m.id} className="tag confirmado">{m.qty}× {data.products.find((p) => p.id === m.productId)?.name} · {money(m.unitCents * m.qty)}</span>)}
        {appt.status !== "cancelado" && <button type="button" className="mini" onClick={() => setSelling(true)}><Icon name="box" /> Vender produto</button>}
      </div>}
      {active(appt) && <>
        <div className="pn-pay" role="radiogroup" aria-label="Forma de pagamento">
          {cov?.covered && <button type="button" role="radio" aria-checked={usePlan} className={"pn-chip" + (usePlan ? " on" : "")} onClick={() => setMethod("plano")}>Usar plano</button>}
          {(["pix", "dinheiro", "credito", "debito"] as PaymentMethod[]).map((m) => <button key={m} type="button" role="radio" aria-checked={method === m} className={"pn-chip" + (method === m ? " on" : "")} onClick={() => setMethod(m)}>{PAYMENT_LABEL[m]}</button>)}
        </div>
        {!usePlan && <div className="pn-value">
          <label htmlFor="ap-value">Valor do atendimento</label>
          <div className="pn-money"><span>R$</span><input id="ap-value" inputMode="decimal" placeholder="a combinar" value={value} onChange={(e) => setValue(e.target.value)} /></div>
          <small>{bad ? "Digite só números, por exemplo 45 ou 45,50." : appt.priceSet ? "Valor definido por quem atendeu." : "Sugestão do serviço. Quem atende pode mudar."}</small>
          {cents !== null && !bad && cents !== appt.priceCents && <button type="button" className="mini" disabled={busy} onClick={() => run({ action: "valor_agendamento", appointmentId: appt.id, priceCents: cents }, "Valor atualizado.")}>Salvar valor</button>}
        </div>}
      </>}
      <div className="pn-actions">
        {appt.status === "agendado" && <button type="button" className="cta" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "confirmado" }, "Horário confirmado.")}>Confirmar</button>}
        {active(appt) && (usePlan
          ? <button type="button" className="cta" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "concluido", usePlan: true }, `Atendimento concluído pelo plano ${cov?.plan.name ?? ""}.`)}>Concluir pelo plano</button>
          : <button type="button" className="cta" disabled={busy || bad || cents === null} title={cents === null ? "Digite o valor cobrado" : undefined}
            onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "concluido", priceCents: cents ?? undefined, paymentMethod: method }, `Atendimento concluído: ${money(cents ?? 0)} no ${PAYMENT_LABEL[method]}.`)}>
            Concluir e cobrar {cents !== null && !bad ? money(cents) : ""}</button>)}
        {active(appt) && <button type="button" className="mini" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "faltou" }, "Marcado como falta.")}>Cliente faltou</button>}
        {active(appt) && <button type="button" className="mini danger" disabled={busy} onClick={() => run({ action: "status_agendamento", appointmentId: appt.id, status: "cancelado" }, "Horário cancelado.")}>Cancelar horário</button>}
        {canChat && <button type="button" className="mini" onClick={() => openChat(appt.clientId)}><Icon name="chat" /> Abrir conversa</button>}
      </div>
    </div>
  </Drawer>;
}

function NewBooking({ data, day, draft, busy, act, onClose }: { data: Dashboard; day: string; draft: { professionalId: string; time: string }; busy: boolean; act: Act; onClose: () => void }) {
  const [pick, setPick] = useState({ pro: draft.professionalId, day, time: draft.time, service: current(data.services)[0]?.id ?? "" });
  const proRow = data.professionals.find((p) => p.id === pick.pro);
  const svcRow = data.services.find((s) => s.id === pick.service);
  const problem = proRow && svcRow && pick.day && pick.time
    ? slotProblem(proRow.id, atTime(pick.day, pick.time), svcRow.durationMin, parseHours(proRow.workHours), data.blocks ?? [], data.appointments) : null;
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
      <label>Serviço<select id="nb-service" name="serviceId" required value={pick.service} onChange={(e) => setPick({ ...pick, service: e.target.value })}>{services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min · {priceLabel(s.priceCents)}</option>)}</select></label>
      <label>Valor combinado (opcional)<div className="pn-money"><span>R$</span><input id="nb-price" name="price" inputMode="decimal" placeholder="usa o preço do serviço" pattern="[0-9.]*([,][0-9]{1,2})?" /></div></label>
      <label>Barbeiro<select id="nb-pro" name="professionalId" value={pick.pro} onChange={(e) => setPick({ ...pick, pro: e.target.value })} required>{team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <div className="pn-pair">
        <label>Dia<input id="nb-date" type="date" name="date" value={pick.day} onChange={(e) => setPick({ ...pick, day: e.target.value })} required /></label>
        <label>Hora<input id="nb-time" type="time" name="time" step={300} value={pick.time} onChange={(e) => setPick({ ...pick, time: e.target.value })} required /></label>
      </div>
      {problem && <p className={"pn-warn" + (problem.startsWith("Fora do expediente") ? "" : " bad")}><Icon name="alert" /> {problem}{problem.startsWith("Fora do expediente") ? " Dá para encaixar mesmo assim." : ""}</p>}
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
  const pending = thread?.messages.filter((m) => !m.reply && m.kind !== "cliente").slice(-1)[0];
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
              {m.kind === "cliente"
                ? <p className={"msg cliente" + (m.attachment ? " media" : "")}><AttachmentView a={parseAttachment(m.attachment)} />{m.body}<time>{hhmm(m.sentAt)}</time></p>
                : <p className={"msg crm" + (m.attachment ? " media" : "")}>{m.kind !== "manual" && <span className="pn-msg-tag">{m.kind === "automacao" ? data.rules.find((r) => r.id === m.ruleId)?.name ?? "Automação" : KIND_LABEL[m.kind]}</span>}<AttachmentView a={parseAttachment(m.attachment)} />{m.body}<time>{when(m.sentAt, now)}{dayKey(m.sentAt) !== dayKey(now) ? ` ${hhmm(m.sentAt)}` : ""}{tick(m)}</time></p>}
              {m.status === "erro" && <small className="pn-wa-err">Não foi enviada: {m.deliveryError ?? "erro no WhatsApp"}</small>}
              {m.reply && m.replyText !== "whatsapp" && <p className="msg cliente">{m.replyText || REPLY_DEFAULT[m.reply]}<time>{m.repliedAt ? hhmm(m.repliedAt) : ""}</time></p>}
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

function Composer({ client, busy, act, say, file, setFile, action = "enviar_mensagem" }: { client: Client; busy: boolean; act: Act; say: (t: string, bad?: boolean) => void; file: File | null; setFile: (f: File | null) => void; action?: string }) {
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
      if (await act({ action, clientId: client.id, body, attachment: att })) {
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
          await act({ action, clientId: client.id, body: "", attachment: { type: "audio", ...up, duration: Math.max(1, Math.round(secs)) } });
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
    const ok = await act({ action: "novo_cliente", name: field(e, "name"), phone: field(e, "phone"), birthday: field(e, "birthday"), email: field(e, "email"), consent: new FormData(form).get("consent") === "on" }, "Cliente cadastrado.");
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
        <label>E-mail para a área do cliente (opcional)<input id="nc-email" type="email" name="email" maxLength={200} /></label>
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
  const reach = useMemo(() => {
    const subscribers = new Set(data.subscriptions.filter((x) => x.status !== "cancelado").map((x) => x.clientId));
    return segmentClients(segment, data.clients, data.appointments as unknown as EngineAppointment[], new Date(now), TZ, subscribers).filter(canContact);
  }, [segment, data, now]);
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
  return <><form onSubmit={(e) => { e.preventDefault(); act({ action: "salvar_config", ...form }, "Automações salvas."); }}>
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
  </form><CustomRules data={data} busy={busy} act={act} /></>;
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
function Configuracoes({ data, busy, act }: Props) {
  return <>
    <Head eyebrow="Configurações" title={<>Deixe o painel com a <span className="hl">cara da sua barbearia</span>.</>} />
    <Aparencia key={data.shop?.themeColor ?? ""} saved={data.shop?.themeColor ?? null} shopName={data.shop?.name ?? ""} busy={busy} act={act} />
  </>;
}

function Cadastros({ data, busy, act, say }: Props) {
  const services = current(data.services);
  const team = current(data.professionals);
  const oldServices = data.services.filter((x) => x.removedAt);
  const oldTeam = data.professionals.filter((x) => x.removedAt);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pro, setPro] = useState<Professional | null>(null);
  const closePro = () => setPro(null);
  const [hoursOf, setHoursOf] = useState<Professional | null>(null);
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
          return <li key={p.id}><span className="avatar sm">{initials(p.name)}</span><div className="pn-person"><b>{p.name}</b><small>{done} atendimentos · comissão {p.commissionPct ?? 40}%{p.email ? ` · ${p.email}` : ""}</small>
              <span className="pn-access-row"><AccessBadge linked={!!p.userId} /><InviteLink role="barbeiro" refId={p.id} name={p.name} email={p.email} linked={!!p.userId} say={say} onAddEmail={() => setPro(p)} /></span></div>
            <button type="button" className="pn-icon-btn sm" aria-label={`Expediente de ${p.name}`} title="Expediente" onClick={() => setHoursOf(p)}><Icon name="clock" /></button>
            <button type="button" className="pn-icon-btn sm" aria-label={`Editar ${p.name}`} title="Comissão e login" onClick={() => setPro(p)}><Icon name="edit" /></button>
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
    <section className="pn-card glow">
      <div className="pn-card-head"><div><small>Quem atende o balcão</small><strong>Recepção</strong></div></div>
      <p className="pn-muted small">Cadastre a pessoa, toque em <b>Gerar link de acesso</b> e mande pelo WhatsApp. Ela cria a própria senha. A recepção vê agenda, clientes, conversas, campanhas e planos. Não vê o financeiro e não mexe em equipe, serviços e automações.</p>
      <ul className="pn-services">{data.members.map((m) => <li key={m.id}><span className="avatar sm">{initials(m.name)}</span><div className="pn-person"><b>{m.name}</b><small>{m.email}</small>
        <span className="pn-access-row"><AccessBadge linked={!!m.userId} /><InviteLink role="recepcao" refId={m.id} name={m.name} email={m.email} linked={!!m.userId} say={say} /></span></div>
        <button type="button" className="mini danger" disabled={busy} onClick={() => act({ action: "remover_membro", memberId: m.id }, `${m.name} não acessa mais o painel.`)}>Remover</button></li>)}</ul>
      <form className="pn-form pn-inline-form" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; if (await act({ action: "convidar_recepcao", name: field(e, "name"), email: field(e, "email") }, "Recepção cadastrada. Agora gere o link de acesso e mande para ela.")) form.reset(); }}>
        <div className="pn-pair">
          <label>Nome<input id="mb-name" name="name" required maxLength={80} /></label>
          <label>E-mail de login<input id="mb-email" name="email" type="email" required maxLength={200} /></label>
        </div>
        <button className="cta" disabled={busy}><Icon name="plus" /> Dar acesso à recepção</button>
      </form>
    </section>
    {data.slug && <ClientAppLink slug={data.slug} say={say} />}
    <Reset busy={busy} act={act} />
    {hoursOf && <ScheduleForm data={data} pro={hoursOf} busy={busy} act={act} onClose={() => setHoursOf(null)} />}
    {pro && <Drawer title={pro.name} onClose={closePro}>
      <form className="pn-form" onSubmit={async (e) => {
        e.preventDefault();
        if (await act({ action: "equipe_barbeiro", professionalId: pro.id, commissionPct: Number(field(e, "pct")), email: field(e, "email") }, `${pro.name} atualizado.`)) setPro(null);
      }}>
        <label>Comissão sobre o valor cobrado (%)<input id="pe-pct" name="pct" type="number" min={0} max={100} defaultValue={pro.commissionPct ?? 40} required /></label>
        <label>E-mail de login na área do barbeiro<input id="pe-email" name="email" type="email" maxLength={200} defaultValue={pro.email ?? ""} placeholder="opcional" /></label>
        <p className="pn-muted small">Com o e-mail cadastrado, gere o link de acesso na lista da equipe e mande para {pro.name}. No painel, {pro.name} vê só a própria agenda, os próprios atendimentos e a comissão. Trocar o e-mail tira o acesso da conta antiga.</p>
        <button className="cta" disabled={busy}>Salvar</button>
      </form>
    </Drawer>}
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

// ---------------------------------------------------------------------------
// "Ver como": o dono confere o que cada área enxerga
// ---------------------------------------------------------------------------
type Roster = { pros: { id: string; name: string }[]; clients: { id: string; name: string }[] };
function ViewAs({ roster, como, onChange }: { roster: Roster; como: { role: Role; id: string | null }; onChange: (c: { role: Role; id: string | null }) => void }) {
  const pick = (role: Role) => {
    if (role === "barbeiro") onChange({ role, id: roster.pros[0]?.id ?? null });
    else if (role === "cliente") onChange({ role, id: roster.clients[0]?.id ?? null });
    else onChange({ role, id: null });
  };
  return <div className="pn-viewas" role="toolbar" aria-label="Ver o painel como">
    <span><Icon name="eye" /> Ver como</span>
    {(["dono", "recepcao", "barbeiro", "cliente"] as Role[]).map((r) => <button key={r} type="button" className={"pn-chip" + (como.role === r ? " on" : "")} onClick={() => pick(r)}>{ROLE_LABEL[r]}</button>)}
    {como.role === "barbeiro" && <select id="va-pro" aria-label="Qual barbeiro" value={como.id ?? ""} onChange={(e) => onChange({ role: "barbeiro", id: e.target.value })}>{roster.pros.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
    {como.role === "cliente" && <select id="va-client" aria-label="Qual cliente" value={como.id ?? ""} onChange={(e) => onChange({ role: "cliente", id: e.target.value })}>{roster.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    <span className="pn-viewas-out"><Logout /></span>
  </div>;
}

// ---------------------------------------------------------------------------
// Área do barbeiro
// ---------------------------------------------------------------------------
function BarberHome({ data, now, busy, act, openChat }: Props) {
  const me = data.professionals.find((p) => p.id === data.viewer.professionalId);
  const today = dayKey(now);
  const month = today.slice(0, 7);
  const mine = data.appointments;
  const todays = mine.filter((a) => dayKey(a.startsAt) === today && a.status !== "cancelado");
  const doneMonth = mine.filter((a) => a.status === "concluido" && dayKey(a.startsAt).slice(0, 7) === month);
  const billed = doneMonth.reduce((s, a) => s + a.priceCents, 0);
  const pct = me?.commissionPct ?? 0;
  const next = mine.filter((a) => active(a) && Date.parse(a.startsAt) + a.durationMin * 60_000 > now).slice(0, 8);
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  const [open, setOpen] = useState<Appointment | null>(null);
  const close = useCallback(() => setOpen(null), []);
  return <>
    <Head eyebrow={longDay(today)} title={<>Bom trabalho, <em>{me?.name ?? "barbeiro"}</em>.</>} />
    <div className="pn-kpis">
      <Kpi icon="calendar" label="Seus atendimentos hoje" value={String(todays.filter((a) => a.status !== "faltou").length)} note={`${todays.filter((a) => a.status === "concluido").length} concluídos`} />
      <Kpi icon="money" label="Você atendeu no mês" value={money(billed)} note={`${doneMonth.length} atendimentos`} />
      <Kpi icon="card" label={`Sua comissão (${pct}%)`} value={money(Math.round(billed * pct / 100))} note="sobre o valor cobrado" />
      <Kpi icon="clock" label="Próximo cliente" value={next[0] ? hhmm(next[0].startsAt) : "—"} note={next[0] ? `${name(next[0].clientId)} · ${next[0].serviceName}` : "Agenda livre"} />
    </div>
    <section className="pn-card glow">
      <div className="pn-card-head"><div><small>Sua fila</small><strong>Próximos atendimentos</strong></div></div>
      <ul className="pn-next">
        {next.map((a) => <li key={a.id}>
          <span className="pn-time">{dayKey(a.startsAt) === today ? hhmm(a.startsAt) : `${shortDate(a.startsAt)} ${hhmm(a.startsAt)}`}</span>
          <div><b>{name(a.clientId)}</b><small>{a.serviceName}{a.referencePhoto ? " · tem foto de referência" : ""}</small></div>
          <button type="button" className="mini" onClick={() => setOpen(a)}>Abrir</button>
        </li>)}
        {!next.length && <li className="pn-muted">Nenhum horário marcado com você.</li>}
      </ul>
    </section>
    {open && <AppointmentDrawer appt={open} data={data} now={now} client={data.clients.find((c) => c.id === open.clientId)} busy={busy} act={act} openChat={openChat} onClose={close} />}
  </>;
}

// ---------------------------------------------------------------------------
// Planos (clube de assinatura)
// ---------------------------------------------------------------------------
function Planos({ data, now, busy, act }: Props) {
  const boss = data.viewer.role === "dono";
  const plans = current(data.plans);
  const [editing, setEditing] = useState<Plan | "novo" | null>(null);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Sub | null>(null);
  const [toCard, setToCard] = useState<Sub | null>(null);
  const closeEdit = () => setEditing(null);
  const closeAdd = () => setAdding(false);
  const subs = data.subscriptions.filter((x) => x.status !== "cancelado");
  const late = subs.filter((x) => subStatus(x, now) === "atrasado");
  const mrr = subs.reduce((s, x) => s + (data.plans.find((p) => p.id === x.planId)?.priceCents ?? 0), 0);
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  return <>
    <Head eyebrow="Clube de assinatura" title="Planos">
      <button type="button" className="mini" onClick={() => setAdding(true)}><Icon name="plus" /> Nova assinatura</button>
      {boss && <button type="button" className="cta" onClick={() => setEditing("novo")}><Icon name="plus" /> Novo plano</button>}
    </Head>
    <div className="pn-kpis three">
      <Kpi icon="users" label="Assinantes" value={String(subs.length)} note={`${subs.length - late.length} em dia`} />
      {boss && <Kpi icon="money" label="Receita recorrente" value={money(mrr)} note="por mês, se todos pagarem" />}
      <Kpi icon="clock" label="Pagamentos atrasados" value={String(late.length)} note={late.length ? "o plano fica parado até pagar" : "tudo em dia"} />
    </div>
    <div className="pn-plans">
      {plans.map((p) => {
        const count = subs.filter((x) => x.planId === p.id).length;
        return <article key={p.id} className="pn-card pn-plan glow">
          <div className="pn-plan-top"><b>{p.name}</b>{boss && <button type="button" className="pn-icon-btn sm" aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}><Icon name="edit" /></button>}</div>
          <strong>{money(p.priceCents)}<small>/mês</small></strong>
          {p.description && <p className="pn-muted small">{p.description}</p>}
          <PlanIncludes plan={p} services={data.services} />
          <span className="pn-pill">{count} assinante{count === 1 ? "" : "s"}</span>
        </article>;
      })}
      {!plans.length && (boss ? <article className="pn-card pn-plan pn-plan-empty glow">
        <b>Monte o primeiro plano da sua barbearia</b>
        <p className="pn-muted small">Você decide tudo: o nome, o preço, quais serviços entram e quantos de cada por mês. Também dá para escrever benefícios do seu jeito.</p>
        <button type="button" className="cta" onClick={() => setEditing("novo")}><Icon name="plus" /> Criar plano</button>
      </article> : <p className="pn-muted">Nenhum plano ainda.</p>)}
    </div>
    <section className="pn-card glow">
      <div className="pn-card-head"><div><small>Quem assina</small><strong>Assinantes</strong></div></div>
      <ul className="pn-next">
        {subs.sort((a, b) => a.renewsAt.localeCompare(b.renewsAt)).map((x) => {
          const plan = data.plans.find((p) => p.id === x.planId);
          const st = subStatus(x, now);
          const card = x.payMode === "cartao";
          return <li key={x.id}>
            <span className="avatar sm">{initials(name(x.clientId))}</span>
            <div><b>{name(x.clientId)}</b><small>{x.planName} · {card ? "cartão automático" : "paga no balcão"} · {usageText(x, plan, data.services, data.appointments)} · {st === "aguardando" ? "esperando o cartão" : st === "atrasado" ? `venceu em ${shortDate(x.renewsAt)}` : `renova em ${shortDate(x.renewsAt)}`}</small></div>
            <span className={"tag " + (st === "atrasado" ? "cancelado" : st === "aguardando" ? "agendado" : "confirmado")}>{st === "atrasado" ? (card ? "Cartão recusado" : "Atrasado") : st === "aguardando" ? "Falta o cartão" : "Em dia"}</span>
            {!card && <button type="button" className="mini on" disabled={busy} onClick={() => setPaying(x)}>Recebi no balcão</button>}
            {card && (st !== "ativo" || x.payUrl) && <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "reenviar_link_cartao", subscriptionId: x.id }, "Link do cartão reenviado pelo WhatsApp.")}>Reenviar link do cartão</button>}
            {card && st !== "ativo" && x.payUrl?.startsWith("#cartao-teste") && <button type="button" className="mini on" disabled={busy} onClick={() => act({ action: "simular_cartao", subscriptionId: x.id }, "Cartão aprovado (simulação).")}>Simular cartão aprovado</button>}
            {!card && data.cardEnabled && <button type="button" className="mini" disabled={busy} onClick={() => setToCard(x)}><Icon name="card" /> Passar para cartão</button>}
            <button type="button" className="mini danger" disabled={busy} onClick={() => { if (confirm(`Cancelar a assinatura de ${name(x.clientId)}?${card ? " A cobrança no cartão para também." : ""}`)) act({ action: "cancelar_assinatura", subscriptionId: x.id }, "Assinatura cancelada."); }}>Cancelar</button>
          </li>;
        })}
        {!subs.length && <li className="pn-muted">Ninguém assina ainda.</li>}
      </ul>
    </section>
    {boss && <CardGateway data={data} busy={busy} act={act} />}
    <Charges data={data} now={now} busy={busy} act={act} onPay={(subId) => setPaying(data.subscriptions.find((x) => x.id === subId) ?? null)} />
    {paying && <PayAtCounter sub={paying} busy={busy} act={act} clientName={name(paying.clientId)} amount={data.plans.find((p) => p.id === paying.planId)?.priceCents ?? 0} onClose={() => setPaying(null)} />}
    {toCard && <Drawer title="Passar para o cartão" onClose={() => setToCard(null)}>
      <form className="pn-form" onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "assinatura_cartao", subscriptionId: toCard.id, cpf: field(e, "cpf") }, "Pronto! O link para cadastrar o cartão foi pelo WhatsApp.")) setToCard(null); }}>
        <p className="pn-sub">{name(toCard.clientId)} recebe pelo WhatsApp um link seguro do Asaas para cadastrar o cartão. {toCard.lastPaidAt ? `Como este mês já está pago, a 1ª cobrança no cartão é em ${shortDate(toCard.renewsAt)}.` : "A 1ª cobrança é hoje."}</p>
        <label>CPF do cliente<input name="cpf" required inputMode="numeric" defaultValue={data.clients.find((c) => c.id === toCard.clientId)?.cpf ?? ""} placeholder="000.000.000-00" /></label>
        <button className="cta" disabled={busy}>Mandar link do cartão</button>
      </form>
    </Drawer>}
    {editing && <PlanForm data={data} plan={editing === "novo" ? null : editing} busy={busy} act={act} onClose={closeEdit} />}
    {adding && <Drawer title="Nova assinatura" onClose={closeAdd}>
      <NewSubscription data={data} plans={plans} busy={busy} act={act} onDone={() => setAdding(false)} />
    </Drawer>}
  </>;
}

type PlanItem = { on: boolean; qty: number; unlimited: boolean };
function PlanForm({ data, plan, busy, act, onClose }: { data: Dashboard; plan: Plan | null; busy: boolean; act: Act; onClose: () => void }) {
  const services = current(data.services);
  const [name, setName] = useState(plan?.name ?? "");
  const [description, setDescription] = useState(plan?.description ?? "");
  const [price, setPrice] = useState(plan ? (plan.priceCents / 100).toFixed(2).replace(".", ",") : "");
  const [discount, setDiscount] = useState(String(plan?.discountPct ?? 0));
  // Cada serviço com a sua quantidade: o dono monta do jeito dele (ex.: 4 cortes + 2 barbas).
  const [items, setItems] = useState<Record<string, PlanItem>>(() => Object.fromEntries((plan?.serviceIds ?? []).map((id) => {
    const lim = plan ? planLimit(plan, id) : null;
    return [id, { on: true, qty: lim ?? 4, unlimited: lim === null }];
  })));
  const [perks, setPerks] = useState<string[]>(plan?.perks?.length ? plan.perks : [""]);
  const [newSvc, setNewSvc] = useState(false);
  const item = (id: string): PlanItem => items[id] ?? { on: false, qty: 4, unlimited: false };
  const setItem = (id: string, patch: Partial<PlanItem>) => setItems((m) => ({ ...m, [id]: { ...item(id), ...patch } }));
  const chosen = services.filter((x) => item(x.id).on);
  const cleanPerks = perks.map((t) => t.trim()).filter(Boolean);
  const cents = toCents(price);
  const preview: Plan = {
    id: "preview", name: name || "Nome do plano", description, priceCents: cents && !Number.isNaN(cents) ? cents : 0, discountPct: Number(discount) || 0,
    serviceIds: chosen.map((x) => x.id), quantity: null, perks: cleanPerks,
    limits: Object.fromEntries(chosen.map((x) => [x.id, item(x.id).unlimited ? null : item(x.id).qty])),
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (cents === null || Number.isNaN(cents)) return;
    const payload = {
      action: plan ? "editar_plano" : "novo_plano", ...(plan ? { planId: plan.id } : {}),
      name: name.trim(), description: description.trim(), priceCents: cents, discountPct: Number(discount) || 0,
      serviceIds: preview.serviceIds, limits: preview.limits, quantity: null, perks: cleanPerks,
    };
    if (await act(payload, plan ? "Plano atualizado." : "Plano criado.")) onClose();
  }
  return <Drawer title={plan ? "Editar plano" : "Novo plano"} onClose={onClose}>
    <form className="pn-form" onSubmit={submit}>
      <label>Nome do plano<input id="pl-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Você escolhe o nome" /></label>
      <label>Preço por mês<div className="pn-money"><span>R$</span><input id="pl-price" required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} pattern="[0-9.]*([,][0-9]{1,2})?" placeholder="0,00" /></div></label>
      <label>Descrição (opcional)<input id="pl-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Uma frase para o cliente entender o plano" /></label>

      <fieldset className="pn-fieldset pn-plan-items"><legend>Serviços do plano e quantidade por mês</legend>
        {services.map((x) => {
          const it = item(x.id);
          return <div key={x.id} className={"pn-plan-item" + (it.on ? " on" : "")}>
            <label className="pn-check"><input type="checkbox" checked={it.on} onChange={(e) => setItem(x.id, { on: e.target.checked })} /> {x.name}</label>
            {it.on && <div className="pn-plan-qty">
              {!it.unlimited && <><button type="button" className="pn-icon-btn sm" aria-label={`Menos ${x.name}`} onClick={() => setItem(x.id, { qty: Math.max(1, it.qty - 1) })}>−</button>
                <input aria-label={`Quantidade de ${x.name} por mês`} type="number" min={1} max={100} value={it.qty} onChange={(e) => setItem(x.id, { qty: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })} />
                <button type="button" className="pn-icon-btn sm" aria-label={`Mais ${x.name}`} onClick={() => setItem(x.id, { qty: Math.min(100, it.qty + 1) })}>+</button></>}
              <label className="pn-check small"><input type="checkbox" checked={it.unlimited} onChange={(e) => setItem(x.id, { unlimited: e.target.checked })} /> à vontade</label>
            </div>}
          </div>;
        })}
        {!services.length && <p className="pn-muted small">Você ainda não cadastrou serviços.</p>}
        {newSvc ? <NewServiceInline busy={busy} act={act} onDone={() => setNewSvc(false)} /> : <button type="button" className="pn-link-btn" onClick={() => setNewSvc(true)}>+ Cadastrar um serviço que não está na lista</button>}
      </fieldset>

      <fieldset className="pn-fieldset"><legend>Benefícios extras (escreva o que quiser)</legend>
        {perks.map((t, i) => <div key={i} className="pn-perk">
          <input aria-label={`Benefício ${i + 1}`} maxLength={120} value={t} onChange={(e) => setPerks((ps) => ps.map((x, j) => j === i ? e.target.value : x))} placeholder="Escreva um benefício" />
          {perks.length > 1 && <button type="button" className="pn-icon-btn sm" aria-label="Tirar benefício" onClick={() => setPerks((ps) => ps.filter((_, j) => j !== i))}><Icon name="x" /></button>}
        </div>)}
        {perks.length < 10 && <button type="button" className="pn-link-btn" onClick={() => setPerks((ps) => [...ps, ""])}>+ Outro benefício</button>}
      </fieldset>

      <label>Desconto nos serviços fora do plano (%)<input id="pl-disc" type="number" min={0} max={100} value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>

      <div className="pn-plan-preview"><small>Assim o cliente vê o plano</small>
        <article className="pn-card pn-plan">
          <div className="pn-plan-top"><b>{preview.name}</b></div>
          <strong>{money(preview.priceCents)}<small>/mês</small></strong>
          {description && <p className="pn-muted small">{description}</p>}
          <PlanIncludes plan={preview} services={data.services} />
          {!chosen.length && !cleanPerks.length && <p className="pn-muted small">Escolha os serviços ou escreva os benefícios.</p>}
        </article>
      </div>

      <button className="cta" disabled={busy || (!chosen.length && !cleanPerks.length)}>{plan ? "Salvar plano" : "Criar plano"}</button>
      {plan && <button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "remover_plano", planId: plan.id }, "Plano tirado do cardápio. Quem assina continua até cancelar.")) onClose(); }}>Tirar o plano do cardápio</button>}
    </form>
  </Drawer>;
}

/** Serviço novo cadastrado sem sair do formulário do plano. */
function NewServiceInline({ busy, act, onDone }: { busy: boolean; act: Act; onDone: () => void }) {
  const [n, setN] = useState(""); const [pr, setPr] = useState(""); const [min, setMin] = useState("30");
  const save = async () => {
    const c = toCents(pr);
    if (!n.trim() || c === null || Number.isNaN(c)) return;
    if (await act({ action: "novo_servico", name: n.trim(), priceCents: c, durationMin: Math.max(5, Number(min) || 30) }, `Serviço “${n.trim()}” cadastrado. Marque ele no plano.`)) onDone();
  };
  return <div className="pn-inline-svc">
    <input aria-label="Nome do serviço" maxLength={80} value={n} onChange={(e) => setN(e.target.value)} placeholder="Nome do serviço" />
    <div className="pn-money"><span>R$</span><input aria-label="Preço do serviço" inputMode="decimal" value={pr} onChange={(e) => setPr(e.target.value)} placeholder="0,00" /></div>
    <input aria-label="Duração em minutos" type="number" min={5} max={480} value={min} onChange={(e) => setMin(e.target.value)} />
    <button type="button" className="mini" disabled={busy} onClick={save}>Cadastrar</button>
    <button type="button" className="pn-link-btn" onClick={onDone}>Cancelar</button>
  </div>;
}

// ---------------------------------------------------------------------------
// Financeiro (só o dono)
// ---------------------------------------------------------------------------
function Financeiro({ data, now }: Props) {
  const [period, setPeriod] = useState<"hoje" | "7d" | "mes">("mes");
  const today = dayKey(now);
  const inPeriod = (iso: string) => {
    const k = dayKey(iso);
    if (period === "hoje") return k === today;
    if (period === "7d") return k > shiftDay(today, -7) && k <= today;
    return k.slice(0, 7) === today.slice(0, 7) && k <= today;
  };
  const done = data.appointments.filter((a) => a.status === "concluido" && inPeriod(a.startsAt));
  const services = done.reduce((s, a) => s + a.priceCents, 0);
  const paidPlans = data.subscriptions.filter((x) => x.lastPaidAt && inPeriod(x.lastPaidAt));
  // Mensalidades pagas no período, pela forma de pagamento (balcão ou cartão).
  const planCash = (data.charges ?? []).filter((c) => c.status === "pago" && c.method && c.paidAt && inPeriod(c.paidAt));
  const plansIn = paidPlans.reduce((s, x) => s + (data.plans.find((p) => p.id === x.planId)?.priceCents ?? 0), 0);
  const paying = done.filter((a) => a.paymentMethod !== "plano");
  const sales = (data.stockMoves ?? []).filter((m) => m.kind === "venda" && inPeriod(m.at));
  const productsIn = sales.reduce((s, m) => s + m.unitCents * m.qty, 0);
  const productProfit = sales.reduce((s, m) => s + (m.unitCents - m.costCents) * m.qty, 0);
  const byMethod = (["pix", "credito", "debito", "dinheiro"] as PaymentMethod[]).map((m) => ({ m,
    v: paying.filter((a) => (a.paymentMethod ?? "pix") === m).reduce((s, a) => s + a.priceCents, 0) + sales.filter((x) => (x.paymentMethod ?? "pix") === m).reduce((s, x) => s + x.unitCents * x.qty, 0)
      + planCash.filter((c) => METHOD_TO_CASH[c.method as PayMethod] === m).reduce((s, c) => s + c.amountCents, 0) }));
  const maxMethod = Math.max(1, ...byMethod.map((x) => x.v));
  const pros = data.professionals.filter((p) => !p.removedAt || done.some((a) => a.professionalId === p.id)).map((p) => {
    const mine = done.filter((a) => a.professionalId === p.id);
    const total = mine.reduce((s, a) => s + a.priceCents, 0);
    return { p, count: mine.length, plan: mine.filter((a) => a.paymentMethod === "plano").length, total, commission: Math.round(total * (p.commissionPct ?? 0) / 100) };
  });
  const commissions = pros.reduce((s, x) => s + x.commission, 0);
  return <>
    <Head eyebrow="Caixa e resultados" title="Financeiro">
      <div className="pn-seg" role="radiogroup" aria-label="Período">
        {([["hoje", "Hoje"], ["7d", "7 dias"], ["mes", "Este mês"]] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={period === v} className={"pn-chip" + (period === v ? " on" : "")} onClick={() => setPeriod(v)}>{l}</button>)}
      </div>
    </Head>
    <div className="pn-kpis">
      <Kpi icon="money" label="Entrou no caixa" value={money(services + plansIn + productsIn)} note={`${money(services)} atendimentos + ${money(plansIn)} planos + ${money(productsIn)} produtos`} />
      <Kpi icon="calendar" label="Atendimentos" value={String(done.length)} note={`ticket médio ${money(paying.length ? Math.round(services / paying.length) : 0)} · ${done.filter((a) => a.paymentMethod === "plano").length} pelo plano`} />
      <Kpi icon="box" label="Produtos vendidos" value={money(productsIn)} note={`lucro de ${money(productProfit)}`} />
      <Kpi icon="users" label="Comissões a pagar" value={money(commissions)} note={`sobra ${money(services + plansIn + productsIn - commissions)}`} />
    </div>
    <div className="pn-grid2">
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>Como pagaram</small><strong>Formas de pagamento</strong></div></div>
        <ul className="pn-bars">{byMethod.map(({ m, v }) => <li key={m}><span>{PAYMENT_LABEL[m]}</span><i><b style={{ width: `${(v / maxMethod) * 100}%` }} /></i><strong>{money(v)}</strong></li>)}</ul>
      </section>
      <section className="pn-card glow">
        <div className="pn-card-head"><div><small>Por barbeiro</small><strong>Produção e comissão</strong></div></div>
        <ul className="pn-next">{pros.map(({ p, count, plan, total, commission }) => <li key={p.id}>
          <span className="avatar sm">{initials(p.name)}</span>
          <div><b>{p.name}</b><small>{count} atendimentos{plan ? ` (${plan} pelo plano)` : ""} · comissão {p.commissionPct ?? 0}%</small></div>
          <span className="pn-fin"><b>{money(total)}</b><small>comissão {money(commission)}</small></span>
        </li>)}</ul>
      </section>
    </div>
  </>;
}

// ---------------------------------------------------------------------------
// Área do cliente (celular primeiro)
// ---------------------------------------------------------------------------
type ClientTab = "inicio" | "marcar" | "horarios" | "planos" | "conversa";
function ClientApp(props: Props & { showLogout?: boolean }) {
  const { data, now, busy, act, showLogout } = props;
  const [tab, setTab] = useState<ClientTab>("inicio");
  const [joining, setJoining] = useState<Plan | null>(null);
  const me = data.clients[0];
  if (!me) return <section className="pn-card pn-narrow"><h1>Cliente não encontrado.</h1></section>;
  const mine = data.appointments.filter((a) => a.clientId === me.id);
  const upcoming = mine.filter((a) => active(a) && Date.parse(a.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const sub = data.subscriptions.find((x) => x.status !== "cancelado");
  const plan = sub ? data.plans.find((p) => p.id === sub.planId) : null;
  const used = sub ? planUsage(sub, data.appointments) : 0;
  const tabs: { id: ClientTab; label: string; icon: IconName }[] = [
    { id: "inicio", label: "Início", icon: "home" }, { id: "marcar", label: "Marcar", icon: "plus" },
    { id: "horarios", label: "Horários", icon: "calendar" }, { id: "planos", label: "Planos", icon: "card" }, { id: "conversa", label: "Conversa", icon: "chat" },
  ];
  const cancel = (a: Appointment) => act({ action: "cancelar_meu_horario", appointmentId: a.id }, "Horário cancelado.");
  return <div className="cl-app">
    <header className="cl-head">
      <BrandLogo width={120} />
      <span className="cl-head-r">{data.shop!.name}{showLogout && <Logout />}</span>
    </header>
    <main className={"cl-main" + (tab === "conversa" ? " fixed" : "")} key={tab}>
      {tab === "inicio" && <>
        <h1>Olá, <em>{firstName(me.name)}</em>!</h1>
        {upcoming[0] ? <section className="pn-card glow cl-next">
          <small>Seu próximo horário</small>
          <strong>{longDay(dayKey(upcoming[0].startsAt))}, {hhmm(upcoming[0].startsAt)}</strong>
          <span>{upcoming[0].serviceName} com {upcoming[0].professionalName}</span>
          <span className={"tag " + upcoming[0].status}>{STATUS_LABEL[upcoming[0].status]}</span>
        </section> : <section className="pn-card glow cl-next"><small>Nenhum horário marcado</small><strong>Bora dar um trato?</strong><button type="button" className="cta" onClick={() => setTab("marcar")}>Marcar horário</button></section>}
        {sub && plan && <section className="pn-card glow cl-plan">
          <small>Seu plano</small><strong>{plan.name}</strong>
          {subStatus(sub, now) === "aguardando" && <div className="cl-card-wait"><span>Falta cadastrar o cartão para liberar o plano.</span>{sub.payUrl?.startsWith("#cartao-teste")
            ? <button type="button" className="cta" disabled={busy} onClick={() => act({ action: "simular_cartao", subscriptionId: sub.id }, "Cartão aprovado (simulação). Plano liberado!")}><Icon name="card" /> Simular cartão aprovado</button>
            : sub.payUrl && <a className="cta" href={sub.payUrl} target="_blank" rel="noreferrer"><Icon name="card" /> Cadastrar cartão</a>}</div>}
          {perService(plan) ? planItems(plan, data.services).map((x) => {
            const u = planUsage(sub, data.appointments, x.id);
            return <div key={x.id} className="cl-usage">{x.limit !== null && <div className="pn-meter"><i style={{ width: `${Math.min(100, (u / x.limit) * 100)}%` }} /></div>}<span>{x.name}: {x.limit === null ? `à vontade · usou ${u}` : `usou ${u} de ${x.limit}`}</span></div>;
          }) : plan.quantity !== null ? <><div className="pn-meter"><i style={{ width: `${Math.min(100, (used / plan.quantity) * 100)}%` }} /></div><span>Usou {used} de {plan.quantity} este mês</span></> : <span>À vontade · usou {used} este mês</span>}
          <span className={"tag " + (subStatus(sub, now) === "atrasado" ? "cancelado" : "confirmado")}>{subStatus(sub, now) === "atrasado" ? `Pagamento atrasado desde ${shortDate(sub.renewsAt)}` : `Renova em ${shortDate(sub.renewsAt)}`}</span>
        </section>}
        <div className="cl-quick">
          <button type="button" onClick={() => setTab("marcar")}><Icon name="plus" size={20} />Marcar horário</button>
          <button type="button" onClick={() => setTab("conversa")}><Icon name="chat" size={20} />Falar com a barbearia</button>
          <button type="button" onClick={() => setTab("planos")}><Icon name="card" size={20} />Planos</button>
        </div>
      </>}
      {tab === "marcar" && <ClientBooking {...props} me={me} onDone={() => setTab("horarios")} />}
      {tab === "horarios" && <>
        <h1>Seus horários</h1>
        <ul className="cl-list">
          {upcoming.map((a) => <li key={a.id} className="pn-card">
            <div><b>{longDay(dayKey(a.startsAt))}, {hhmm(a.startsAt)}</b><small>{a.serviceName} com {a.professionalName}</small></div>
            <span className={"tag " + a.status}>{STATUS_LABEL[a.status]}</span>
            <button type="button" className="mini danger" disabled={busy} onClick={() => cancel(a)}>Cancelar</button>
          </li>)}
          {!upcoming.length && <li className="pn-muted">Nenhum horário marcado.</li>}
        </ul>
        <h2 className="cl-sub">Histórico</h2>
        <ul className="cl-list">{mine.filter((a) => !upcoming.includes(a)).slice(-10).reverse().map((a) => <li key={a.id} className="pn-card">
          <div><b>{shortDate(a.startsAt)} · {a.serviceName}</b><small>{a.professionalName}{a.paymentMethod === "plano" ? " · pelo plano" : ""}</small></div>
          <span className={"tag " + a.status}>{STATUS_LABEL[a.status]}</span>
        </li>)}</ul>
      </>}
      {tab === "planos" && <>
        <h1>Planos da barbearia</h1>
        <div className="pn-plans">{data.plans.map((p) => {
          const mineNow = sub?.planId === p.id;
          return <article key={p.id} className="pn-card pn-plan glow">
            <div className="pn-plan-top"><b>{p.name}</b>{mineNow && <span className="tag confirmado">Seu plano</span>}</div>
            <strong>{money(p.priceCents)}<small>/mês</small></strong>
            {p.description && <p className="pn-muted small">{p.description}</p>}
            <PlanIncludes plan={p} services={data.services} />
            {!sub && <button type="button" className="cta" disabled={busy} onClick={() => setJoining(p)}>Assinar</button>}
          </article>;
        })}</div>
        {!data.plans.length && <p className="pn-muted">A barbearia ainda não tem planos.</p>}
        {joining && <ClientJoin plan={joining} me={me} data={data} busy={busy} act={act} onClose={() => setJoining(null)} />}
      </>}
      {tab === "conversa" && <ClientChat {...props} me={me} />}
    </main>
    <nav className="cl-tabs" aria-label="Seções">
      {tabs.map((t) => <button key={t.id} type="button" className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}><Icon name={t.icon} size={20} /><span>{t.label}</span></button>)}
    </nav>
  </div>;
}

function ClientBooking({ data, now, busy, act, say, me, onDone }: Props & { me: Client; onDone: () => void }) {
  const services = current(data.services);
  const pros = current(data.professionals);
  // Pode escolher mais de um: ex. sobrancelha + risquinho. Ficam em sequência, na ordem em que foram tocados.
  const [picked, setPicked] = useState<string[]>([]);
  const [proId, setProId] = useState<string>("qualquer");
  const [day, setDay] = useState(dayKey(now));
  const [slot, setSlot] = useState<{ time: string; proId: string } | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const chosen = picked.map((id) => services.find((s) => s.id === id)).filter((s): s is Service => !!s);
  const service = chosen[0];
  const totalMin = chosen.reduce((sum, s) => sum + s.durationMin, 0);
  const priceOf = (s: Service) => {
    const c = coverage(me.id, s.id, data.subscriptions, data.plans, data.appointments, now);
    return c?.covered ? 0 : c?.discountPct ? Math.round(s.priceCents * (100 - c.discountPct) / 100) : s.priceCents;
  };
  const totalCents = chosen.reduce((sum, s) => sum + priceOf(s), 0);
  const toggle = (id: string) => { setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]); setSlot(null); };
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(dayKey(now), i));
  // Horários livres do barbeiro escolhido (ou de qualquer um, pegando o primeiro livre).
  const seen = new Map<string, string>();
  if (service) {
    for (const p of proId === "qualquer" ? pros : pros.filter((x) => x.id === proId)) {
      for (const t of openSlots(day, totalMin, p.id, parseHours(p.workHours), data.blocks ?? [], data.appointments, now)) if (!seen.has(t)) seen.set(t, p.id);
    }
  }
  const slots = [...seen.entries()].sort().map(([time, pid]) => ({ time, proId: pid }));
  async function confirm() {
    if (!service || !slot) return;
    setSending(true);
    try {
      let referencePhoto: Record<string, unknown> | undefined;
      if (photo) { const up = await upload(photo); referencePhoto = { type: "image", ...up }; }
      const ok = await act({ action: "novo_agendamento", clientId: me.id, serviceId: service.id, extraServiceIds: chosen.slice(1).map((s) => s.id), professionalId: slot.proId, startsAt: new Date(`${day}T${slot.time}:00${OFFSET}`).toISOString(), referencePhoto },
        `Horário marcado: ${longDay(day)}, ${slot.time}.`);
      if (ok) onDone();
    } catch (e) {
      say(e instanceof Error ? e.message : "Não foi possível marcar.", true);
    } finally {
      setSending(false);
    }
  }
  return <>
    <h1>Marcar horário</h1>
    <h2 className="cl-sub">1. Serviços <small>pode escolher mais de um</small></h2>
    <div className="cl-options">{services.map((s) => {
      const c = coverage(me.id, s.id, data.subscriptions, data.plans, data.appointments, now);
      const on = picked.includes(s.id);
      return <button key={s.id} type="button" aria-pressed={on} className={"cl-option" + (on ? " on" : "")} onClick={() => toggle(s.id)}>
        {on && <span className="cl-check"><Icon name="check" size={12} /></span>}
        <b>{s.name}</b><small>{s.durationMin} min · {c?.covered ? "no seu plano" : priceLabel(priceOf(s))}</small>
      </button>;
    })}</div>
    {chosen.length > 1 && <p className="cl-total"><b>{chosen.map((s) => s.name).join(" + ")}</b> · {totalMin} min · {totalCents ? priceLabel(totalCents) : "no seu plano"}</p>}
    {service && <>
      <h2 className="cl-sub">2. Barbeiro</h2>
      <div className="cl-options row">
        <button type="button" className={"cl-option" + (proId === "qualquer" ? " on" : "")} onClick={() => { setProId("qualquer"); setSlot(null); }}><b>Qualquer um</b><small>o primeiro livre</small></button>
        {pros.map((p) => <button key={p.id} type="button" className={"cl-option" + (proId === p.id ? " on" : "")} onClick={() => { setProId(p.id); setSlot(null); }}><span className="avatar sm">{initials(p.name)}</span><b>{p.name}</b></button>)}
      </div>
      <h2 className="cl-sub">3. Dia e hora</h2>
      <div className="cl-days">{days.map((d) => <button key={d} type="button" className={"cl-day" + (day === d ? " on" : "")} onClick={() => { setDay(d); setSlot(null); }}>
        <small>{new Date(`${d}T12:00:00${OFFSET}`).toLocaleDateString("pt-BR", { timeZone: TZ, weekday: "short" }).replace(".", "")}</small><b>{d.slice(8)}</b>
      </button>)}</div>
      <div className="cl-slots">{slots.map((x) => <button key={x.time} type="button" className={"pn-chip" + (slot?.time === x.time ? " on" : "")} onClick={() => setSlot(x)}>{x.time}</button>)}</div>
      {!slots.length && <p className="pn-muted">Sem horários livres nesse dia. Tente outro dia ou outro barbeiro.</p>}
    </>}
    {slot && service && <section className="pn-card glow cl-confirm">
      <h2 className="cl-sub">4. Foto de referência (opcional)</h2>
      <label className="cl-photo">
        <input type="file" accept="image/*" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        <Icon name="camera" size={20} /> {photo ? photo.name : "Anexar foto do corte ou do risquinho"}
      </label>
      <p><b>{chosen.map((s) => s.name).join(" + ")}</b> com {pros.find((p) => p.id === slot.proId)?.name} · {longDay(day)}, {slot.time} · {totalMin} min · {totalCents ? priceLabel(totalCents) : "no seu plano"}</p>
      <button type="button" className="cta" disabled={busy || sending} onClick={confirm}>{sending ? "Marcando…" : "Confirmar horário"}</button>
    </section>}
  </>;
}

function ClientChat({ data, now, busy, act, say, me }: Props & { me: Client }) {
  const msgs = [...data.messages].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  const body = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight }); }, [msgs.length]);
  return <section className="pn-card pn-chat cl-chat">
    <div className="pn-chat-top"><span className="avatar">{initials(data.shop!.name)}</span><div><b>{data.shop!.name}</b><small>Resposta pelo WhatsApp da barbearia</small></div></div>
    <div className="pn-chat-body" ref={body}>
      {msgs.map((m) => <div key={m.id} className="pn-msgs">
        {m.kind === "cliente"
          ? <p className={"msg crm" + (m.attachment ? " media" : "")}><AttachmentView a={parseAttachment(m.attachment)} />{m.body}<time>{when(m.sentAt, now)}{tick(m)}</time></p>
          : <p className={"msg cliente" + (m.attachment ? " media" : "")}><AttachmentView a={parseAttachment(m.attachment)} />{m.body}<time>{when(m.sentAt, now)}</time></p>}
        {m.reply && m.replyText !== "whatsapp" && <p className="msg crm">{m.replyText || REPLY_DEFAULT[m.reply]}<time>{m.repliedAt ? hhmm(m.repliedAt) : ""}</time></p>}
      </div>)}
      {!msgs.length && <p className="pn-muted center">Mande uma mensagem para a barbearia.</p>}
    </div>
    <Composer client={me} busy={busy} act={act} say={say} file={file} setFile={setFile} action="mensagem_cliente" />
  </section>;
}

// ---------------------------------------------------------------------------
// Automações criadas pela barbearia
// ---------------------------------------------------------------------------
type RuleDraft = Omit<RuleRow, "id"> & { id?: string };
const RULE_MODELS: RuleDraft[] = [
  { name: "Avaliação do atendimento", trigger: "apos_atendimento", offset: 1, serviceId: null, professionalId: null, enabled: true,
    message: "Oi, {nome}! O que achou do seu {servico} com o {profissional}? Responda com uma nota de 1 a 5 ⭐" },
  { name: "Lembrete na véspera", trigger: "antes_horario", offset: 24, serviceId: null, professionalId: null, enabled: true,
    message: "Oi, {nome}! Amanhã às {horario} tem {servico} com o {profissional}. Te esperamos!" },
  { name: "Remarcar quem faltou", trigger: "faltou", offset: 2, serviceId: null, professionalId: null, enabled: true,
    message: "Oi, {nome}! Sentimos sua falta hoje. Quer remarcar seu {servico}? É só responder aqui." },
  { name: "Boas-vindas", trigger: "primeira_visita", offset: 1, serviceId: null, professionalId: null, enabled: true,
    message: "{nome}, valeu por conhecer a {barbearia}! Salva nosso número: é por aqui que você marca seus horários." },
  { name: "Sumiu há 45 dias", trigger: "sem_visita", offset: 45, serviceId: null, professionalId: null, enabled: true,
    message: "Oi, {nome}! Faz tempo que você não aparece. Que tal voltar essa semana? Temos horários livres." },
  { name: "Aniversário chegando", trigger: "antes_aniversario", offset: 3, serviceId: null, professionalId: null, enabled: true,
    message: "{nome}, seu aniversário é dia {data}! Já garante o corte pra chegar no estilo 🎉" },
  { name: "Plano vencendo", trigger: "plano_vencendo", offset: 3, serviceId: null, professionalId: null, enabled: true,
    message: "Oi, {nome}! Seu {plano} renova em {data}. Pode deixar o pagamento em dia pelo Pix 😉" },
];
const RULE_VARS: Record<RuleTrigger, string[]> = {
  apos_atendimento: ["nome", "servico", "profissional", "data", "barbearia"],
  antes_horario: ["nome", "servico", "profissional", "horario", "data", "barbearia"],
  faltou: ["nome", "servico", "profissional", "data", "barbearia"],
  sem_visita: ["nome", "servico", "data", "barbearia"],
  primeira_visita: ["nome", "barbearia"],
  antes_aniversario: ["nome", "data", "barbearia"],
  plano_vencendo: ["nome", "plano", "data", "barbearia"],
};
const ruleWhen = (r: { trigger: RuleTrigger; offset: number }) => {
  const label = TRIGGERS[r.trigger].label;
  return `${r.offset} ${r.offset === 1 ? label.replace(/^dias/, "dia").replace(/^horas/, "hora") : label}`;
};

function CustomRules({ data, busy, act }: { data: Dashboard; busy: boolean; act: Act }) {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const close = useCallback(() => setDraft(null), []);
  const sent = (id: string) => data.messages.filter((m) => m.ruleId === id).length;
  const svc = (id: string | null) => (id ? data.services.find((s) => s.id === id)?.name : null);
  const pro = (id: string | null) => (id ? data.professionals.find((p) => p.id === id)?.name : null);
  return <>
    <header className="pn-head pn-head-sub"><div><span className="eyebrow">Do seu jeito</span><h2>Suas automações</h2></div>
      <button type="button" className="cta" onClick={() => setDraft({ ...RULE_MODELS[0], name: "", message: "" })}><Icon name="plus" /> Nova automação</button></header>
    <div className="pn-rules-list">
      {data.rules.map((r) => <article key={r.id} className={"pn-card pn-myrule glow" + (r.enabled ? "" : " off")}>
        <div className="pn-myrule-top">
          <span className="pn-kpi-icon"><Icon name="bolt" size={18} /></span>
          <div><b>{r.name}</b><small>{ruleWhen(r)}{svc(r.serviceId) ? ` · só ${svc(r.serviceId)}` : ""}{pro(r.professionalId) ? ` · só com ${pro(r.professionalId)}` : ""}</small></div>
          <label className="pn-switch"><input type="checkbox" checked={r.enabled} disabled={busy} onChange={(e) => act({ action: "editar_regra", ruleId: r.id, ...r, enabled: e.target.checked }, e.target.checked ? `${r.name} ligada.` : `${r.name} desligada.`)} /><i /><span className="sr">{r.enabled ? "Ligada" : "Desligada"}</span></label>
        </div>
        <p className="msg crm">{r.message}</p>
        <div className="pn-actions"><small className="pn-muted">{sent(r.id)} enviada{sent(r.id) === 1 ? "" : "s"}</small>
          <button type="button" className="mini" onClick={() => setDraft(r)}><Icon name="edit" /> Editar</button>
          <button type="button" className="mini danger" disabled={busy} onClick={() => act({ action: "remover_regra", ruleId: r.id }, "Automação apagada.")}>Apagar</button></div>
      </article>)}
      {!data.rules.length && <p className="pn-muted">Nenhuma automação sua ainda. Comece por um modelo abaixo.</p>}
    </div>
    <section className="pn-card pn-models">
      <div className="pn-card-head"><div><small>Comece por um modelo</small><strong>Ideias que funcionam em barbearia</strong></div></div>
      <div className="pn-model-grid">{RULE_MODELS.map((m) => <button key={m.name} type="button" className="pn-model" onClick={() => setDraft(m)}>
        <b>{m.name}</b><small>{ruleWhen(m)}</small>
      </button>)}</div>
    </section>
    {draft && <RuleForm data={data} draft={draft} busy={busy} act={act} onClose={close} />}
  </>;
}

function RuleForm({ data, draft, busy, act, onClose }: { data: Dashboard; draft: RuleDraft; busy: boolean; act: Act; onClose: () => void }) {
  const [r, setR] = useState<RuleDraft>(draft);
  const set = <K extends keyof RuleDraft>(k: K, v: RuleDraft[K]) => setR((x) => ({ ...x, [k]: v }));
  const meta = TRIGGERS[r.trigger];
  const filters = meta.usesAppointment || r.trigger === "sem_visita" || r.trigger === "primeira_visita";
  const sample = { nome: "Caio", barbearia: data.shop!.name, servico: data.services[0]?.name ?? "Corte", profissional: data.professionals[0]?.name ?? "Lucas", data: "18/03", horario: "15:30", plano: data.plans[0]?.name ?? "Plano Corte" };
  const box = useRef<HTMLTextAreaElement>(null);
  const addVar = (v: string) => { set("message", `${r.message}{${v}}`); box.current?.focus(); };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const payload = { action: r.id ? "editar_regra" : "nova_regra", ...(r.id ? { ruleId: r.id } : {}), name: r.name, trigger: r.trigger, offset: r.offset,
      serviceId: filters ? r.serviceId : null, professionalId: filters ? r.professionalId : null, message: r.message, enabled: r.enabled };
    if (await act(payload, r.id ? "Automação salva." : "Automação criada. Ela já está trabalhando.")) onClose();
  }
  return <Drawer title={r.id ? "Editar automação" : "Nova automação"} onClose={onClose}>
    <form className="pn-form" onSubmit={submit}>
      <label>Nome<input id="rl-name" required maxLength={80} value={r.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Hora da hidratação" /></label>
      <div className="pn-when">
        <span>Quando</span>
        <input id="rl-offset" type="number" min={0} max={365} value={r.offset} onChange={(e) => set("offset", Number(e.target.value))} aria-label="Quantidade" />
        <select id="rl-trigger" value={r.trigger} onChange={(e) => set("trigger", e.target.value as RuleTrigger)} aria-label="Gatilho">
          {(Object.keys(TRIGGERS) as RuleTrigger[]).map((t) => <option key={t} value={t}>{TRIGGERS[t].label}</option>)}
        </select>
      </div>
      {filters && <div className="pn-pair">
        <label>Só para o serviço<select id="rl-service" value={r.serviceId ?? ""} onChange={(e) => set("serviceId", e.target.value || null)}><option value="">Qualquer serviço</option>{current(data.services).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Só com o barbeiro<select id="rl-pro" value={r.professionalId ?? ""} onChange={(e) => set("professionalId", e.target.value || null)}><option value="">Qualquer barbeiro</option>{current(data.professionals).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>}
      <label>Mensagem pelo WhatsApp<textarea ref={box} id="rl-message" rows={4} required maxLength={1000} value={r.message} onChange={(e) => set("message", e.target.value)} placeholder="Oi, {nome}! …" /></label>
      <div className="pn-vars"><small>Inserir:</small>{RULE_VARS[r.trigger].map((v) => <button key={v} type="button" className="pn-chip" onClick={() => addVar(v)}>{`{${v}}`}</button>)}</div>
      <div className="pn-rule-preview"><small>Prévia</small><p className="msg crm">{render(r.message || "…", sample)}<time>✓✓</time></p></div>
      <label className="pn-check"><input id="rl-enabled" type="checkbox" checked={r.enabled} onChange={(e) => set("enabled", e.target.checked)} /> Ligada (começa a enviar assim que salvar)</label>
      <p className="pn-muted small">Só recebe quem autorizou mensagens. Cada cliente recebe no máximo uma vez por atendimento ou ocasião.</p>
      <button className="cta" disabled={busy}>{r.id ? "Salvar automação" : "Criar automação"}</button>
    </form>
  </Drawer>;
}

// ---------------------------------------------------------------------------
// Bloqueios, folgas, expediente e lista de espera
// ---------------------------------------------------------------------------
function BlockForm({ data, day, busy, act, onClose }: { data: Dashboard; day: string; busy: boolean; act: Act; onClose: () => void }) {
  const mineOnly = data.viewer.role === "barbeiro";
  const team = mineOnly ? data.professionals.filter((p) => p.id === data.viewer.professionalId) : current(data.professionals);
  const [allDay, setAllDay] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = field(e, "day"), until = field(e, "until") || d;
    const range = allDay ? dayOffRange(d, until) : { startsAt: new Date(atTime(d, field(e, "from"))).toISOString(), endsAt: new Date(atTime(d, field(e, "to"))).toISOString() };
    if (await act({ action: "novo_bloqueio", professionalId: field(e, "pro"), ...range, reason: field(e, "reason"), kind: allDay ? "folga" : "bloqueio" }, allDay ? "Folga marcada na agenda." : "Horário bloqueado.")) onClose();
  }
  return <Drawer title="Bloquear horário" onClose={onClose}>
    <form className="pn-form" onSubmit={submit}>
      <label>Barbeiro<select id="bl-pro" name="pro">{team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <div className="pn-seg" role="radiogroup" aria-label="Tipo">
        <button type="button" role="radio" aria-checked={!allDay} className={"pn-chip" + (!allDay ? " on" : "")} onClick={() => setAllDay(false)}>Algumas horas</button>
        <button type="button" role="radio" aria-checked={allDay} className={"pn-chip" + (allDay ? " on" : "")} onClick={() => setAllDay(true)}>Dia inteiro / férias</button>
      </div>
      <div className="pn-pair">
        <label>{allDay ? "De" : "Dia"}<input id="bl-day" type="date" name="day" defaultValue={day} required /></label>
        {allDay && <label>Até<input id="bl-until" type="date" name="until" defaultValue={day} required /></label>}
      </div>
      {!allDay && <div className="pn-pair">
        <label>Das<input id="bl-from" type="time" name="from" step={900} defaultValue="12:00" required /></label>
        <label>Até<input id="bl-to" type="time" name="to" step={900} defaultValue="13:00" required /></label>
      </div>}
      <label>Motivo<input id="bl-reason" name="reason" maxLength={120} placeholder={allDay ? "Ex.: Férias, folga, curso" : "Ex.: Almoço, médico"} /></label>
      <p className="pn-muted small">O horário some da marcação do cliente e da lista de espera. Quem já tem horário marcado nesse período continua marcado.</p>
      <button className="cta" disabled={busy}>{allDay ? "Marcar folga" : "Bloquear"}</button>
    </form>
  </Drawer>;
}

function WaitForm({ data, day, busy, act, onClose }: { data: Dashboard; day: string; busy: boolean; act: Act; onClose: () => void }) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (await act({ action: "nova_espera", clientId: field(e, "client"), serviceId: field(e, "service"), professionalId: field(e, "pro") || null, day: field(e, "day"), from: field(e, "from"), to: field(e, "to") },
      "Cliente na lista de espera. O CRM avisa pelo WhatsApp quando abrir vaga.")) onClose();
  }
  return <Drawer title="Lista de espera" onClose={onClose}>
    <form className="pn-form" onSubmit={submit}>
      <label>Cliente<select id="wt-client" name="client" required>{[...data.clients].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Serviço<select id="wt-service" name="service" required>{current(data.services).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Barbeiro<select id="wt-pro" name="pro"><option value="">Qualquer um</option>{current(data.professionals).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Dia<input id="wt-day" type="date" name="day" defaultValue={day} required /></label>
      <div className="pn-pair">
        <label>A partir de<input id="wt-from" type="time" name="from" step={1800} defaultValue="09:00" required /></label>
        <label>Até<input id="wt-to" type="time" name="to" step={1800} defaultValue="19:00" required /></label>
      </div>
      <p className="pn-muted small">Quando abrir uma vaga que sirva (alguém cancelou, por exemplo), o cliente recebe um aviso pelo WhatsApp e a vaga aparece aqui para marcar com um clique.</p>
      <button className="cta" disabled={busy}>Colocar na lista de espera</button>
    </form>
  </Drawer>;
}

function Waitlist({ data, now, busy, act, onAdd }: { data: Dashboard; now: number; busy: boolean; act: Act; onAdd: () => void }) {
  const today = dayKey(now);
  const entries = (data.waitlist ?? []).filter((w) => w.status === "ativo" && w.day >= today);
  const matches = waitlistMatches(entries.map((w) => ({ ...w, from: w.fromTime, to: w.toTime })), data.services, data.professionals, data.blocks ?? [], data.appointments, now);
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  const svc = (id: string) => data.services.find((s) => s.id === id)?.name ?? "";
  const pro = (id: string | null) => (id ? data.professionals.find((p) => p.id === id)?.name ?? "" : "qualquer barbeiro");
  return <section className="pn-card glow pn-wait">
    <div className="pn-card-head"><div><small>Lista de espera</small><strong>{entries.length ? `${entries.length} esperando vaga` : "Ninguém esperando"}</strong></div>
      <button type="button" className="mini" onClick={onAdd}><Icon name="plus" /> Adicionar</button></div>
    <ul className="pn-next">
      {entries.map((w) => {
        const m = matches.find((x) => x.entry.id === w.id);
        return <li key={w.id}>
          <span className="avatar sm">{initials(name(w.clientId))}</span>
          <div><b>{name(w.clientId)}</b><small>{svc(w.serviceId)} · {pro(w.professionalId)} · {shortDate(`${w.day}T12:00:00${OFFSET}`)} entre {w.fromTime} e {w.toTime}</small></div>
          {m ? <button type="button" className="cta sm" disabled={busy} onClick={() => act({ action: "marcar_espera", entryId: w.id, professionalId: m.professionalId, startsAt: m.startsAt }, `Marcado: ${name(w.clientId)} às ${m.time} com ${pro(m.professionalId)}.`)}>
            Vaga às {m.time} com {pro(m.professionalId)}: marcar</button>
            : <span className="tag agendado">Aguardando vaga</span>}
          <button type="button" className="pn-icon-btn sm" aria-label="Tirar da lista" disabled={busy} onClick={() => act({ action: "remover_espera", entryId: w.id }, "Tirado da lista de espera.")}><Icon name="x" /></button>
        </li>;
      })}
      {!entries.length && <li className="pn-muted">Quando não tiver horário pro cliente, coloque ele aqui: o CRM avisa sozinho quando abrir vaga.</li>}
    </ul>
  </section>;
}

function ScheduleForm({ data, pro, busy, act, onClose }: { data: Dashboard; pro: Professional; busy: boolean; act: Act; onClose: () => void }) {
  const [hours, setHours] = useState<WeekHours>(() => parseHours(pro.workHours));
  const offs = (data.blocks ?? []).filter((b) => b.professionalId === pro.id && b.kind === "folga").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const setDay = (d: string, v: [string, string] | null) => setHours((h) => ({ ...h, [d]: v }));
  return <Drawer title={`Expediente de ${pro.name}`} onClose={onClose}>
    <form className="pn-form" onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "salvar_expediente", professionalId: pro.id, hours }, `Expediente de ${pro.name} salvo.`)) onClose(); }}>
      <div className="pn-week">
        {[1, 2, 3, 4, 5, 6, 0].map((n) => {
          const d = String(n), v = hours[d];
          return <div key={d} className={"pn-weekday" + (v ? "" : " off")}>
            <label className="pn-check"><input type="checkbox" checked={!!v} onChange={(e) => setDay(d, e.target.checked ? (DEFAULT_HOURS[d] ?? ["09:00", "18:00"]) : null)} /> {WEEKDAYS[n]}</label>
            {v ? <span className="pn-times">
              <input type="time" step={900} aria-label={`${WEEKDAYS[n]} começa`} value={v[0]} onChange={(e) => setDay(d, [e.target.value, v[1]])} />
              <span>às</span>
              <input type="time" step={900} aria-label={`${WEEKDAYS[n]} termina`} value={v[1]} onChange={(e) => setDay(d, [v[0], e.target.value])} />
            </span> : <span className="pn-muted small">Folga</span>}
          </div>;
        })}
      </div>
      <button className="cta" disabled={busy}>Salvar expediente</button>
    </form>
    <div className="pn-offs">
      <h3>Folgas e férias</h3>
      <ul className="pn-services">{offs.map((b) => <li key={b.id}><span className="pn-kpi-icon"><Icon name="calendar" /></span>
        <div><b>{b.reason || "Folga"}</b><small>{shortDate(b.startsAt)} até {shortDate(b.endsAt)}</small></div>
        <button type="button" className="mini danger" disabled={busy} onClick={() => act({ action: "remover_bloqueio", blockId: b.id }, "Folga removida.")}>Remover</button></li>)}
        {!offs.length && <li className="pn-muted">Nenhuma folga marcada.</li>}</ul>
      <form className="pn-form pn-inline-form" onSubmit={async (e) => {
        e.preventDefault(); const form = e.currentTarget;
        if (await act({ action: "novo_bloqueio", professionalId: pro.id, ...dayOffRange(field(e, "from"), field(e, "to") || field(e, "from")), reason: field(e, "reason") || "Folga", kind: "folga" }, "Folga marcada.")) form.reset();
      }}>
        <div className="pn-pair">
          <label>De<input type="date" name="from" required /></label>
          <label>Até<input type="date" name="to" required /></label>
        </div>
        <label>Motivo<input name="reason" maxLength={120} placeholder="Ex.: Férias" /></label>
        <button className="mini" disabled={busy}><Icon name="plus" /> Marcar folga</button>
      </form>
    </div>
  </Drawer>;
}

// ---------------------------------------------------------------------------
// Produtos e estoque
// ---------------------------------------------------------------------------
function Produtos({ data, now, busy, act }: Props) {
  const boss = data.viewer.role === "dono";
  const items = current(data.products ?? []);
  const low = items.filter((p) => p.stock <= p.minStock);
  const [editing, setEditing] = useState<Product | "novo" | null>(null);
  const [selling, setSelling] = useState<Product | null>(null);
  const [restock, setRestock] = useState<Product | null>(null);
  const month = dayKey(now).slice(0, 7);
  const sales = (data.stockMoves ?? []).filter((m) => m.kind === "venda");
  const monthSales = sales.filter((m) => dayKey(m.at).slice(0, 7) === month);
  const revenue = monthSales.reduce((s, m) => s + m.unitCents * m.qty, 0);
  const margin = monthSales.reduce((s, m) => s + (m.unitCents - m.costCents) * m.qty, 0);
  const stockValue = items.reduce((s, p) => s + p.costCents * p.stock, 0);
  const pname = (id: string) => data.products.find((p) => p.id === id)?.name ?? "Produto";
  const cname = (id: string | null) => (id ? data.clients.find((c) => c.id === id)?.name ?? "" : "Venda avulsa");
  return <>
    <Head eyebrow="Loja da barbearia" title="Produtos e estoque">
      {boss && <button type="button" className="cta" onClick={() => setEditing("novo")}><Icon name="plus" /> Novo produto</button>}
    </Head>
    <div className="pn-kpis">
      <Kpi icon="money" label="Vendas de produtos no mês" value={money(revenue)} note={`${monthSales.reduce((s, m) => s + m.qty, 0)} itens vendidos`} />
      {boss && <Kpi icon="chart" label="Lucro nos produtos" value={money(margin)} note="venda menos custo" />}
      {boss && <Kpi icon="box" label="Valor parado no estoque" value={money(stockValue)} note="pelo preço de custo" />}
      <Kpi icon="alert" label="Estoque baixo" value={String(low.length)} note={low.length ? low.map((p) => p.name).join(", ") : "tudo abastecido"} />
    </div>
    <div className="pn-products">
      {items.map((p) => {
        const pct = Math.min(100, (p.stock / Math.max(1, p.minStock * 3)) * 100);
        const isLow = p.stock <= p.minStock;
        return <article key={p.id} className={"pn-card pn-product glow" + (isLow ? " low" : "")}>
          <div className="pn-plan-top"><b>{p.name}</b>{boss && <button type="button" className="pn-icon-btn sm" aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}><Icon name="edit" /></button>}</div>
          <strong>{money(p.priceCents)}</strong>
          {boss && <small className="pn-muted">custo {money(p.costCents)} · lucro {money(p.priceCents - p.costCents)} por unidade</small>}
          <div className="pn-stock"><div className="pn-meter"><i style={{ width: `${pct}%` }} /></div><span>{p.stock} em estoque{isLow ? ` · mínimo ${p.minStock}` : ""}</span></div>
          {isLow && <span className="tag cancelado"><Icon name="alert" /> Repor estoque</span>}
          <div className="pn-actions">
            <button type="button" className="cta sm" disabled={busy || p.stock < 1} onClick={() => setSelling(p)}>Vender</button>
            <button type="button" className="mini" onClick={() => setRestock(p)}><Icon name="plus" /> Entrada</button>
          </div>
        </article>;
      })}
      {!items.length && <p className="pn-muted">Nenhum produto ainda.{boss ? " Cadastre no botão “Novo produto”." : ""}</p>}
    </div>
    <section className="pn-card glow">
      <div className="pn-card-head"><div><small>Últimas movimentações</small><strong>Vendas e entradas</strong></div></div>
      <ul className="pn-next">{(data.stockMoves ?? []).slice(0, 15).map((m) => <li key={m.id}>
        <span className={"pn-kpi-icon" + (m.kind === "venda" ? "" : " in")}><Icon name={m.kind === "venda" ? "money" : "box"} /></span>
        <div><b>{m.qty}× {pname(m.productId)}</b><small>{m.kind === "venda" ? `${cname(m.clientId)} · ${PAYMENT_LABEL[(m.paymentMethod ?? "pix") as PaymentMethod]}` : "Entrada no estoque"} · {shortDate(m.at)} {hhmm(m.at)}</small></div>
        {m.kind === "venda" ? <span className="pn-fin"><b>{money(m.unitCents * m.qty)}</b></span> : <span className="tag confirmado">+{m.qty}</span>}
      </li>)}</ul>
    </section>
    {editing && <ProductForm product={editing === "novo" ? null : editing} busy={busy} act={act} onClose={() => setEditing(null)} />}
    {selling && <SellForm data={data} product={selling} busy={busy} act={act} onClose={() => setSelling(null)} />}
    {restock && <Drawer title={`Entrada: ${restock.name}`} onClose={() => setRestock(null)}>
      <form className="pn-form" onSubmit={async (e) => {
        e.preventDefault();
        const cost = toCents(field(e, "cost"));
        if (Number.isNaN(cost)) return;
        if (await act({ action: "entrada_estoque", productId: restock.id, qty: Number(field(e, "qty")), costCents: cost ?? undefined }, "Estoque atualizado.")) setRestock(null);
      }}>
        <label>Quantidade que chegou<input id="rs-qty" name="qty" type="number" min={1} max={10000} defaultValue={10} required /></label>
        <label>Custo por unidade (opcional)<div className="pn-money"><span>R$</span><input id="rs-cost" name="cost" inputMode="decimal" placeholder={(restock.costCents / 100).toFixed(2).replace(".", ",")} /></div></label>
        <p className="pn-muted small">Hoje tem {restock.stock} em estoque.</p>
        <button className="cta" disabled={busy}>Dar entrada</button>
      </form>
    </Drawer>}
  </>;
}

function ProductForm({ product, busy, act, onClose }: { product: Product | null; busy: boolean; act: Act; onClose: () => void }) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const price = toCents(field(e, "price")), cost = toCents(field(e, "cost"));
    if (price === null || Number.isNaN(price) || Number.isNaN(cost)) return;
    const base = { name: field(e, "name"), priceCents: price, costCents: cost ?? 0, minStock: Number(field(e, "min") || 0) };
    const payload = product ? { action: "editar_produto", productId: product.id, ...base } : { action: "novo_produto", ...base, stock: Number(field(e, "stock") || 0) };
    if (await act(payload, product ? "Produto atualizado." : "Produto cadastrado.")) onClose();
  }
  const fmt = (c?: number) => (c !== undefined ? (c / 100).toFixed(2).replace(".", ",") : "");
  return <Drawer title={product ? "Editar produto" : "Novo produto"} onClose={onClose}>
    <form className="pn-form" onSubmit={submit}>
      <label>Nome<input id="pd-name" name="name" required maxLength={80} defaultValue={product?.name} placeholder="Ex.: Pomada modeladora" /></label>
      <div className="pn-pair">
        <label>Preço de venda<div className="pn-money"><span>R$</span><input id="pd-price" name="price" required inputMode="decimal" defaultValue={fmt(product?.priceCents)} /></div></label>
        <label>Custo<div className="pn-money"><span>R$</span><input id="pd-cost" name="cost" inputMode="decimal" defaultValue={fmt(product?.costCents)} placeholder="0,00" /></div></label>
      </div>
      <div className="pn-pair">
        {!product && <label>Quantidade em estoque<input id="pd-stock" name="stock" type="number" min={0} defaultValue={0} /></label>}
        <label>Avisar quando chegar a<input id="pd-min" name="min" type="number" min={0} defaultValue={product?.minStock ?? 3} /></label>
      </div>
      <button className="cta" disabled={busy}>{product ? "Salvar produto" : "Cadastrar produto"}</button>
      {product && <button type="button" className="mini danger" disabled={busy} onClick={async () => { if (await act({ action: "remover_produto", productId: product.id }, "Produto tirado da loja.")) onClose(); }}>Tirar da loja</button>}
    </form>
  </Drawer>;
}

function SellForm({ data, product, appointment, busy, act, onClose }: { data: Dashboard; product?: Product | null; appointment?: Appointment; busy: boolean; act: Act; onClose: () => void }) {
  const items = current(data.products ?? []).filter((p) => p.stock > 0);
  const [productId, setProductId] = useState(product?.id ?? items[0]?.id ?? "");
  const [qty, setQty] = useState(1);
  const [method, setMethod] = useState<PaymentMethod>((appointment?.paymentMethod as PaymentMethod) || "pix");
  const p = items.find((x) => x.id === productId);
  return <Drawer title={appointment ? "Vender produto no atendimento" : "Vender produto"} onClose={onClose}>
    <form className="pn-form" onSubmit={async (e) => {
      e.preventDefault();
      if (await act({ action: "venda_produto", productId, qty, paymentMethod: method === "plano" ? "pix" : method, appointmentId: appointment?.id ?? null, clientId: appointment ? undefined : field(e, "client") || null },
        `Venda registrada: ${qty}× ${p?.name ?? ""}.`)) onClose();
    }}>
      <label>Produto<select id="sl-product" value={productId} onChange={(e) => setProductId(e.target.value)}>{items.map((x) => <option key={x.id} value={x.id}>{x.name} · {money(x.priceCents)} · {x.stock} no estoque</option>)}</select></label>
      <label>Quantidade<input id="sl-qty" type="number" min={1} max={p?.stock ?? 1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} /></label>
      {!appointment && <label>Cliente (opcional)<select id="sl-client" name="client"><option value="">Venda avulsa</option>{[...data.clients].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <div className="pn-pay" role="radiogroup" aria-label="Forma de pagamento">
        {(["pix", "dinheiro", "credito", "debito"] as PaymentMethod[]).map((m) => <button key={m} type="button" role="radio" aria-checked={method === m} className={"pn-chip" + (method === m ? " on" : "")} onClick={() => setMethod(m)}>{PAYMENT_LABEL[m]}</button>)}
      </div>
      <button className="cta" disabled={busy || !p}>Vender {p ? money(p.priceCents * qty) : ""}</button>
    </form>
  </Drawer>;
}

// ---------------------------------------------------------------------------
// Cobranças dos planos e alertas do dia
// ---------------------------------------------------------------------------
function Charges({ data, now, busy, act, onPay }: { data: Dashboard; now: number; busy: boolean; act: Act; onPay: (subscriptionId: string) => void }) {
  const boss = data.viewer.role === "dono";
  const list = data.charges ?? [];
  const name = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";
  const st = (c: Charge) => chargeStatus(c, now);
  const open = list.filter((c) => st(c) !== "pago" && st(c) !== "cancelado");
  const paidMonth = list.filter((c) => c.status === "pago" && c.paidAt && dayKey(c.paidAt).slice(0, 7) === dayKey(now).slice(0, 7));
  const [days, setDays] = useState(data.settings?.billingDaysBefore ?? 3);
  const [copied, setCopied] = useState<string | null>(null);
  const enabled = data.settings?.billingEnabled ?? true;
  const subsNoCharge = data.subscriptions.filter((x) => x.status !== "cancelado" && x.payMode !== "cartao" && !list.some((c) => c.subscriptionId === x.id && c.dueAt.slice(0, 10) === x.renewsAt.slice(0, 10) && c.status !== "cancelado"));
  async function copy(c: Charge) {
    try { await navigator.clipboard.writeText(c.pixCode ?? ""); setCopied(c.id); setTimeout(() => setCopied(null), 1800); } catch { setCopied(null); }
  }
  return <section className="pn-card glow pn-charges">
    <div className="pn-card-head"><div><small>Cobrança automática</small><strong>Cobranças dos planos</strong></div>
      <span className="pn-pill">Balcão + {data.cardEnabled ? "cartão automático" : "cartão desligado"}</span></div>
    {boss && <div className="pn-billing">
      <label className="pn-switch"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => act({ action: "salvar_cobranca", billingEnabled: e.target.checked, billingDaysBefore: days }, e.target.checked ? "Cobrança automática ligada." : "Cobrança automática desligada.")} /><i /><span>{enabled ? "Ligada" : "Desligada"}</span></label>
      <span>Lembrar o cliente</span>
      <input id="bl-days" type="number" min={0} max={15} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Dias antes do vencimento" />
      <span>dias antes do vencimento, pelo WhatsApp</span>
      {days !== (data.settings?.billingDaysBefore ?? 3) && <button type="button" className="mini on" disabled={busy} onClick={() => act({ action: "salvar_cobranca", billingEnabled: enabled, billingDaysBefore: days }, "Cobrança atualizada.")}>Salvar</button>}
    </div>}
    <div className="pn-charge-sum">
      <span><b>{open.length}</b> em aberto · {money(open.reduce((s, c) => s + c.amountCents, 0))}</span>
      <span><b>{open.filter((c) => st(c) === "vencido").length}</b> vencidas</span>
      <span><b>{paidMonth.length}</b> pagas no mês · {money(paidMonth.reduce((s, c) => s + c.amountCents, 0))}</span>
    </div>
    <ul className="pn-next">
      {list.filter((c) => c.status !== "cancelado").slice(0, 20).map((c) => {
        const s = st(c);
        return <li key={c.id}>
          <span className="avatar sm">{initials(name(c.clientId))}</span>
          <div><b>{name(c.clientId)}</b><small>{c.description} · {money(c.amountCents)}{c.paidAt ? ` · pago em ${shortDate(c.paidAt)}` : ""}</small></div>
          <span className={"tag " + (s === "pago" ? "confirmado" : s === "vencido" ? "cancelado" : "agendado")}>{s === "pago" ? "Pago" : s === "vencido" ? "Vencido" : "Aguardando"}</span>
          {s !== "pago" && c.pixCode && <button type="button" className="mini" onClick={() => copy(c)}><Icon name="copy" /> {copied === c.id ? "Copiado" : "Pix copia e cola"}</button>}
          {s !== "pago" && c.provider === "balcao" && c.subscriptionId && <button type="button" className="mini on" disabled={busy} onClick={() => onPay(c.subscriptionId!)}>Recebi no balcão</button>}
          {s !== "pago" && c.provider === "asaas" && c.payUrl && <a className="mini" href={c.payUrl} target="_blank" rel="noreferrer">Fatura do cartão</a>}
          {s === "pago" && c.method && <span className="pn-pill">{PAY_METHOD_LABEL[c.method as PayMethod] ?? c.method}</span>}
          {s !== "pago" && c.provider === "simulado" && <button type="button" className="mini on" disabled={busy} onClick={() => act({ action: "simular_pagamento", chargeId: c.id }, `Pagamento de ${name(c.clientId)} confirmado. Plano renovado.`)}>Simular pagamento recebido</button>}
          {s !== "pago" && <button type="button" className="pn-icon-btn sm" aria-label="Cancelar cobrança" disabled={busy} onClick={() => act({ action: "cancelar_cobranca", chargeId: c.id }, "Cobrança cancelada.")}><Icon name="x" /></button>}
        </li>;
      })}
      {!list.length && <li className="pn-muted">As cobranças aparecem aqui quando um plano estiver perto de vencer.</li>}
    </ul>
    {subsNoCharge.length > 0 && <details className="pn-old"><summary>Gerar cobrança agora para um assinante</summary>
      <ul className="pn-services">{subsNoCharge.map((x) => <li key={x.id}><div><b>{name(x.clientId)}</b><small>{x.planName} · vence {shortDate(x.renewsAt)}</small></div>
        <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "gerar_cobranca", subscriptionId: x.id }, "Cobrança gerada.")}>Gerar cobrança</button></li>)}</ul>
    </details>}
    <p className="pn-muted small">Quem paga no balcão recebe um lembrete antes de vencer; você marca “Recebi no balcão” (Pix, dinheiro ou maquininha) e o recibo vai pelo WhatsApp. Quem paga no cartão é cobrado sozinho todo mês pelo Asaas e a baixa é automática.</p>
  </section>;
}

function Alerts({ data, now, setView }: { data: Dashboard; now: number; setView: (v: View) => void }) {
  const low = current(data.products ?? []).filter((p) => p.stock <= p.minStock);
  const late = (data.charges ?? []).filter((c) => chargeStatus(c, now) === "vencido");
  const entries = (data.waitlist ?? []).filter((w) => w.status === "ativo" && w.day >= dayKey(now));
  const matches = waitlistMatches(entries.map((w) => ({ ...w, from: w.fromTime, to: w.toTime })), data.services, data.professionals, data.blocks ?? [], data.appointments, now);
  const items: { icon: IconName; text: string; view: View; tone: string }[] = [];
  if (matches.length) items.push({ icon: "list", text: `${matches.length} cliente${matches.length > 1 ? "s" : ""} da lista de espera ${matches.length > 1 ? "têm" : "tem"} vaga agora`, view: "agenda", tone: "good" });
  if (late.length) items.push({ icon: "card", text: `${late.length} cobrança${late.length > 1 ? "s" : ""} de plano vencida${late.length > 1 ? "s" : ""}`, view: "planos", tone: "bad" });
  if (low.length) items.push({ icon: "box", text: `Estoque baixo: ${low.map((p) => p.name).join(", ")}`, view: "produtos", tone: "warn" });
  if (!items.length || data.viewer.role === "barbeiro") return null;
  return <div className="pn-alerts">{items.map((i) => <button key={i.text} type="button" className={"pn-alert-chip " + i.tone} onClick={() => setView(i.view)}><Icon name={i.icon} /> {i.text} <Icon name="right" /></button>)}</div>;
}

// ---------------------------------------------------------------------------
// Conectar o WhatsApp da barbearia (Z-API): dados da instância → QR code → conectado.
type QrState = { qr?: string; needsPasskey?: boolean; error?: string; tries: number; loading: boolean };

function WhatsApp({ data, busy, act, say }: Props) {
  const wa = data.whatsapp ?? null;
  // Com o servidor da Barbermark o dono não digita nada: só aperta Conectar e lê o QR code.
  const server = !!data.waServer;
  const [editing, setEditing] = useState(!wa || (server && wa.provider === "zapi" && wa.status !== "conectado") || (server && wa.status === "desconectado"));
  const [qr, setQr] = useState<QrState>({ tries: 0, loading: false });
  const [code, setCode] = useState("");
  const pending = data.messages.filter((m) => m.status === "pendente").length;
  const failed = data.messages.filter((m) => m.status === "erro").length;
  const connected = wa?.status === "conectado";

  const fetchQr = useCallback(async () => {
    setQr((q) => ({ ...q, loading: true }));
    try {
      const res = await fetch("/api/whatsapp/conexao", { cache: "no-store" });
      const body = await res.json().catch(() => ({})) as { connection?: WaConnection; qr?: string; needsPasskey?: boolean; error?: string };
      if (body.connection?.status === "conectado") { setQr({ tries: 0, loading: false }); await act({ action: "whatsapp_status" }, body.connection.provider === "simulado" ? "Conexão simulada concluída." : "WhatsApp conectado! As mensagens já saem pelo seu número."); return; }
      setQr((q) => ({ qr: body.qr, needsPasskey: body.needsPasskey, error: body.error, tries: q.tries + 1, loading: false }));
    } catch {
      setQr((q) => ({ ...q, error: "Sem resposta do servidor.", tries: q.tries + 1, loading: false }));
    }
  }, [act]);

  // O QR muda a cada 20 a 40 segundos: busca um novo a cada 15s por uns 2 minutos e depois pede um toque.
  const waiting = !!wa && !connected && !editing;
  const maxTries = server ? 8 : 3;
  useEffect(() => {
    if (!waiting || qr.tries >= maxTries) return;
    const t = setTimeout(fetchQr, qr.tries === 0 && !qr.loading ? 0 : 15_000);
    return () => clearTimeout(t);
  }, [waiting, qr.tries, qr.loading, fetchQr, maxTries]);

  const askCode = async (phone: string) => {
    const res = await fetch("/api/whatsapp/conexao", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }) });
    const body = await res.json().catch(() => ({})) as { code?: string; error?: string };
    if (body.code) setCode(body.code); else say(body.error ?? "Não foi possível gerar o código.", true);
  };

  return <>
    <Head eyebrow="WhatsApp da barbearia" title={connected ? <>Seu WhatsApp está <span className="hl">conectado</span>.</> : <>Conecte o <span className="hl">WhatsApp</span> da barbearia.</>}>
      {wa && <span className={"tag " + (connected ? "confirmado" : wa.status === "desconectado" ? "cancelado" : "agendado")}>{connected ? "Conectado" : wa.status === "desconectado" ? "Desconectado" : "Aguardando leitura do QR"}</span>}
    </Head>

    <div className="pn-grid2">
      <section className="pn-card glow">
        {connected ? <>
          <h2><Icon name="check" size={18} /> Tudo certo</h2>
          {wa?.provider === "simulado" && <p className="pn-wa-demo">Link de teste: a conexão é uma simulação e nenhuma mensagem sai de verdade. No sistema no ar, aqui aparece o número real da barbearia.</p>}
          <p className="pn-sub">Lembretes, campanhas, cobranças e mensagens do chat saem pelo número {wa?.phone ? <b>{wa.phone}</b> : "conectado"}. Quando o cliente responde, a conversa aparece em <b>Conversas</b>.</p>
          <div className="pn-wa-stats">
            <div><b>{pending}</b><small>na fila</small></div>
            <div><b>{failed}</b><small>com erro</small></div>
            <div><b>{wa?.connectedAt ? new Date(wa.connectedAt).toLocaleDateString("pt-BR") : "—"}</b><small>conectado em</small></div>
          </div>
          {failed > 0 && <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "whatsapp_reenviar" }, "Reenviando as mensagens com erro.")}>Tentar enviar de novo ({failed})</button>}
          <form className="pn-form pn-wa-test" onSubmit={(e) => { e.preventDefault(); act({ action: "whatsapp_teste", phone: field(e, "phone") }, "Mensagem de teste enviada. Confira no celular."); }}>
            <label>Mandar uma mensagem de teste para<input name="phone" required inputMode="tel" placeholder="(11) 98888-7777" /></label>
            <button className="cta" disabled={busy}><Icon name="send" /> Enviar teste</button>
          </form>
          <button type="button" className="pn-link-btn danger" disabled={busy} onClick={() => { if (confirm("Desconectar o WhatsApp? As mensagens voltam para o modo de teste até você conectar de novo.")) act({ action: "whatsapp_desconectar" }, "WhatsApp desconectado."); }}>Desconectar este número</button>
        </> : waiting ? <>
          <h2><Icon name="qr" size={18} /> Leia o QR code com o celular da barbearia</h2>
          <ol className="pn-steps">
            <li>Abra o <b>WhatsApp</b> (ou WhatsApp Business) no celular da barbearia.</li>
            <li>Toque em <b>⋮ Mais opções</b> ou <b>Configurações</b> → <b>Aparelhos conectados</b>.</li>
            <li>Toque em <b>Conectar um aparelho</b> e aponte para o código.</li>
          </ol>
          {wa?.provider === "simulado" && <p className="pn-wa-demo">Link de teste: este QR é só demonstração. Em alguns segundos a tela simula a leitura e mostra como fica conectado.</p>}
          <div className="pn-qr">
            {qr.qr ? <img src={qr.qr.startsWith("data:") ? qr.qr : `data:image/png;base64,${qr.qr}`} alt="QR code para conectar o WhatsApp" width={240} height={240} />
              : <span>{qr.loading ? "Gerando QR code…" : qr.error ?? "Gerando QR code…"}</span>}
          </div>
          {qr.tries >= maxTries ? <button type="button" className="cta" onClick={() => setQr({ tries: 0, loading: false })}>Gerar novo QR code</button>
            : <p className="pn-sub small">O código muda a cada 15 segundos. Assim que você ler, esta tela muda sozinha.</p>}
          {(qr.needsPasskey || qr.tries >= 1) && <details className="pn-wa-code" open={qr.needsPasskey}>
            <summary>Seu celular não lê o QR? Conecte com código</summary>
            {code ? <p className="pn-code">{code}</p> : <form className="pn-form" onSubmit={(e) => { e.preventDefault(); askCode(field(e, "phone")); }}>
              <label>Número do WhatsApp da barbearia<input name="phone" required inputMode="tel" placeholder="(11) 98888-7777" /></label>
              <button className="mini">Gerar código</button>
            </form>}
            <small>No celular: Aparelhos conectados → Conectar um aparelho → <b>Conectar com número de telefone</b> e digite o código.</small>
          </details>}
          {wa?.provider === "zapi" && !server && <button type="button" className="pn-link-btn" onClick={() => setEditing(true)}>Trocar os dados da Z-API</button>}
        </> : server ? <>
          <h2><Icon name="qr" size={18} /> Conectar o WhatsApp da barbearia</h2>
          <p className="pn-sub">Funciona igual ao <b>WhatsApp Web</b>: você lê um QR code com o celular da barbearia e pronto. O número continua funcionando normal no celular.</p>
          {wa?.status === "desconectado" && <p className="pn-wa-demo">O WhatsApp foi desconectado. As mensagens ficam guardadas na fila e saem quando você conectar de novo.</p>}
          <button type="button" className="cta" disabled={busy} onClick={async () => {
            if (await act({ action: "whatsapp_conectar" }, "Pronto! Agora leia o QR code.")) { setEditing(false); setQr({ tries: 0, loading: false }); }
          }}><Icon name="qr" /> Conectar WhatsApp</button>
        </> : <>
          <h2><Icon name="lock" size={18} /> Dados da sua instância Z-API</h2>
          <p className="pn-sub">Na Z-API, abra sua instância e copie os 3 dados abaixo. Eles ficam guardados só no servidor e não aparecem de novo nesta tela.</p>
          <form className="pn-form" onSubmit={async (e) => {
            e.preventDefault();
            const ok = await act({ action: "whatsapp_salvar", instanceId: field(e, "instanceId"), token: field(e, "token"), clientToken: field(e, "clientToken") }, "Dados salvos. Agora leia o QR code.");
            if (ok) { setEditing(false); setQr({ tries: 0, loading: false }); }
          }}>
            <label>ID da instância<input name="instanceId" required autoComplete="off" spellCheck={false} placeholder="3C2A…" /></label>
            <label>Token da instância<input name="token" required autoComplete="off" spellCheck={false} type="password" /></label>
            <label>Token de segurança da conta (Client-Token)<input name="clientToken" required autoComplete="off" spellCheck={false} type="password" /></label>
            <button className="cta" disabled={busy}>Salvar e gerar QR code</button>
            {wa && <button type="button" className="pn-link-btn" onClick={() => setEditing(false)}>Cancelar</button>}
          </form>
        </>}
      </section>

      <section className="pn-card">
        <h2><Icon name="chat" size={18} /> Como funciona</h2>
        <ul className="pn-checks">
          <li><Icon name="check" /><span>Cada barbearia conecta o <b>próprio número</b>. O cliente recebe a mensagem do WhatsApp que ele já conhece.</span></li>
          <li><Icon name="check" /><span>Lembretes, retorno, aniversário, campanhas e cobranças saem sozinhos, em lotes pequenos para proteger o número.</span></li>
          <li><Icon name="check" /><span>O cliente respondeu <b>“Sim”</b>? O horário é confirmado. <b>“Não”</b> cancela e libera a vaga. <b>“Parar”</b> tira das mensagens automáticas.</span></li>
          <li><Icon name="check" /><span>Fotos, áudios, documentos e localização que o cliente manda aparecem em <b>Conversas</b>, junto com o histórico dele.</span></li>
          <li><Icon name="check" /><span>Cliente novo que chama no WhatsApp vira cadastro automaticamente.</span></li>
        </ul>
        <p className="pn-sub small">Dica: use um número só da barbearia (de preferência WhatsApp Business) e deixe o celular com internet e bateria.</p>
      </section>
    </div>
  </>;
}

// ---------------------------------------------------------------------------
// Pagamentos dos planos: balcão (Pix, dinheiro, maquininha) e cartão automático (Asaas)
// ---------------------------------------------------------------------------
function PayAtCounter({ sub, clientName, amount, busy, act, onClose }: { sub: Sub; clientName: string; amount: number; busy: boolean; act: Act; onClose: () => void }) {
  return <Drawer title="Pagamento no balcão" onClose={onClose}>
    <div className="pn-form">
      <p className="pn-sub"><b>{clientName}</b> · {sub.planName} · {money(amount)}</p>
      <p className="pn-muted small">Como ele pagou? O plano fica em dia, entra no caixa e o recibo vai pelo WhatsApp.</p>
      <div className="pn-paygrid">
        {COUNTER.map((m) => <button key={m} type="button" className="pn-paybtn" disabled={busy} onClick={async () => { if (await act({ action: "registrar_pagamento", subscriptionId: sub.id, method: m }, `${PAY_METHOD_LABEL[m]}: pagamento registrado.`)) onClose(); }}>
          <Icon name={m === "dinheiro" ? "money" : m === "pix_balcao" ? "qr" : "card"} size={22} /><b>{PAY_METHOD_LABEL[m]}</b>
        </button>)}
      </div>
    </div>
  </Drawer>;
}

function NewSubscription({ data, plans, busy, act, onDone }: { data: Dashboard; plans: Plan[]; busy: boolean; act: Act; onDone: () => void }) {
  const [mode, setMode] = useState<"balcao" | "cartao">("balcao");
  const [method, setMethod] = useState<PayMethod | "depois">("pix_balcao");
  const [clientId, setClientId] = useState("");
  const client = data.clients.find((c) => c.id === clientId);
  return <form className="pn-form" onSubmit={async (e) => {
    e.preventDefault();
    const payload = { action: "assinar_plano", clientId: field(e, "clientId"), planId: field(e, "planId"), payMode: mode,
      ...(mode === "balcao" && method !== "depois" ? { method } : {}), ...(mode === "cartao" ? { cpf: field(e, "cpf") } : {}) };
    if (await act(payload, mode === "cartao" ? "Assinatura criada. O link do cartão foi pelo WhatsApp." : method === "depois" ? "Assinatura criada. Pagamento fica em aberto." : "Assinatura criada e paga.")) onDone();
  }}>
    <label>Cliente<select id="ns-client" name="clientId" required value={clientId} onChange={(e) => setClientId(e.target.value)}>
      <option value="" disabled>Escolha o cliente</option>
      {[...data.clients].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    <label>Plano<select id="ns-plan" name="planId" required>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.priceCents)}/mês</option>)}</select></label>
    <fieldset className="pn-fieldset"><legend>Como vai pagar</legend>
      <div className="pn-paygrid two">
        <button type="button" className={"pn-paybtn" + (mode === "balcao" ? " on" : "")} onClick={() => setMode("balcao")}><Icon name="home" size={22} /><b>No balcão</b><small>Pix, dinheiro ou maquininha, todo mês</small></button>
        <button type="button" className={"pn-paybtn" + (mode === "cartao" ? " on" : "")} disabled={!data.cardEnabled} onClick={() => setMode("cartao")}><Icon name="card" size={22} /><b>Cartão automático</b><small>{data.cardEnabled ? "cobra sozinho todo mês" : "conecte o Asaas abaixo"}</small></button>
      </div>
      {mode === "balcao" ? <label>Pagou agora?<select value={method} onChange={(e) => setMethod(e.target.value as PayMethod | "depois")}>
        {COUNTER.map((m) => <option key={m} value={m}>Sim, {PAY_METHOD_LABEL[m].toLowerCase()}</option>)}
        <option value="depois">Ainda não, paga depois</option>
      </select></label>
        : <label>CPF do cliente (o Asaas exige para cartão)<input name="cpf" required inputMode="numeric" defaultValue={client?.cpf ?? ""} key={clientId} placeholder="000.000.000-00" /></label>}
      {mode === "cartao" && <p className="pn-muted small">O cliente recebe pelo WhatsApp um link seguro do Asaas para colocar o cartão. O plano libera quando o 1º pagamento passar.</p>}
    </fieldset>
    <button className="cta" disabled={busy || !plans.length}>Criar assinatura</button>
  </form>;
}

function CardGateway({ data, busy, act }: { data: Dashboard; busy: boolean; act: Act }) {
  const gw = data.gateway ?? null;
  const [env, setEnv] = useState<"producao" | "sandbox">("producao");
  return <section className="pn-card glow pn-gateway">
    <div className="pn-card-head"><div><small>Receber no cartão de crédito</small><strong>Cartão automático (Asaas)</strong></div>
      <span className={"tag " + (gw ? "confirmado" : "agendado")}>{gw ? (gw.env === "sandbox" ? "Conectado · teste" : "Conectado") : "Desligado"}</span></div>
    {gw ? <>
      <p className="pn-sub">O cliente cadastra o cartão uma vez e o Asaas cobra todo mês sozinho. O dinheiro cai na conta Asaas da barbearia e a baixa no plano é automática. Chave terminando em <b>…{gw.keyEnd}</b>.</p>
      {!gw.webhookOk && <p className="pn-wa-demo">Falta o aviso automático (webhook). {gw.lastError ?? ""} No Asaas: Integrações → Webhooks, e conecte de novo aqui.</p>}
      {gw.provider === "simulado" && <p className="pn-wa-demo">Link de teste: o cartão é simulado. Nenhuma cobrança de verdade é feita.</p>}
      <button type="button" className="pn-link-btn danger" disabled={busy} onClick={() => { if (confirm("Desligar o cartão? Assinaturas que já estão no cartão continuam no Asaas até você cancelar.")) act({ action: "gateway_desconectar" }, "Cartão desligado."); }}>Desconectar o Asaas</button>
    </> : <form className="pn-form" onSubmit={(e) => { e.preventDefault(); act({ action: "gateway_salvar", apiKey: field(e, "apiKey"), env }, "Asaas conectado! Já dá para assinar no cartão."); }}>
      <ol className="pn-steps">
        <li>Crie a conta da barbearia no <b>Asaas</b> (asaas.com) e complete os dados comerciais para liberar o cartão.</li>
        <li>No Asaas: <b>Integrações → Chaves de API</b> → gerar chave.</li>
        <li>Cole a chave aqui. A chave fica guardada só no servidor.</li>
      </ol>
      <label>Chave da API do Asaas<input name="apiKey" required type="password" autoComplete="off" spellCheck={false} placeholder="$aact_…" /></label>
      <div className="pn-chips">
        <button type="button" className={"pn-chip" + (env === "producao" ? " on" : "")} onClick={() => setEnv("producao")}>Produção (dinheiro de verdade)</button>
        <button type="button" className={"pn-chip" + (env === "sandbox" ? " on" : "")} onClick={() => setEnv("sandbox")}>Teste (sandbox)</button>
      </div>
      <button className="cta" disabled={busy}>Conectar o Asaas</button>
      <p className="pn-muted small">Pix e dinheiro continuam no balcão, sem taxa de gateway. O Asaas cobra uma taxa por venda no cartão (veja no site deles).</p>
    </form>}
  </section>;
}

/** Cliente assinando pelo app: paga no balcão ou cadastra o cartão (cobrança automática). */
function ClientJoin({ plan, me, data, busy, act, onClose }: { plan: Plan; me: Client; data: Dashboard; busy: boolean; act: Act; onClose: () => void }) {
  const [mode, setMode] = useState<"balcao" | "cartao">("balcao");
  return <Drawer title={`Assinar ${plan.name}`} onClose={onClose}>
    <form className="pn-form" onSubmit={async (e) => {
      e.preventDefault();
      const ok = await act({ action: "assinar_plano", planId: plan.id, payMode: mode, ...(mode === "cartao" ? { cpf: field(e, "cpf") } : {}) },
        mode === "cartao" ? "Quase lá! Cadastre o cartão no link para liberar o plano." : `Pronto! Você assinou o ${plan.name}. Pague no balcão na sua próxima visita.`);
      if (!ok) return;
      const sub = ok.subscriptions.find((x) => x.planId === plan.id && x.status !== "cancelado");
      if (mode === "cartao" && sub?.payUrl && !sub.payUrl.startsWith("#")) window.open(sub.payUrl, "_blank", "noopener");
      onClose();
    }}>
      <p className="pn-sub"><b>{money(plan.priceCents)}</b> por mês</p>
      <div className="pn-paygrid two">
        <button type="button" className={"pn-paybtn" + (mode === "balcao" ? " on" : "")} onClick={() => setMode("balcao")}><Icon name="home" size={22} /><b>Pagar no balcão</b><small>Pix, dinheiro ou cartão na barbearia</small></button>
        {data.cardEnabled && <button type="button" className={"pn-paybtn" + (mode === "cartao" ? " on" : "")} onClick={() => setMode("cartao")}><Icon name="card" size={22} /><b>Cartão de crédito</b><small>Cobrança automática todo mês</small></button>}
      </div>
      {mode === "cartao" && <>
        <label>Seu CPF<input name="cpf" required inputMode="numeric" defaultValue={me.cpf ?? ""} placeholder="000.000.000-00" /></label>
        <p className="pn-muted small">Você coloca o cartão na página segura do Asaas. A barbearia não vê os dados do seu cartão. Dá para cancelar quando quiser.</p>
      </>}
      <button className="cta" disabled={busy}>{mode === "cartao" ? "Continuar para o cartão" : "Assinar"}</button>
    </form>
  </Drawer>;
}
