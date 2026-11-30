"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import "./painel.css";

type Settings = {
  reminderEnabled: boolean; reminderMinutes: number; reminderTemplate: string;
  returnEnabled: boolean; returnGraceDays: number; returnMinVisits: number; returnTemplate: string;
  birthdayEnabled: boolean; birthdayDiscount: string; birthdayTemplate: string;
};
type Client = {
  id: string; name: string; phone: string; birthday: string | null; consent: boolean; optedOutAt: string | null;
  visits: number; lastVisit: string | null; intervalDays: number | null; returnDueAt: string | null;
};
type Service = { id: string; name: string; durationMin: number; priceCents: number };
type Professional = { id: string; name: string };
type Appointment = {
  id: string; clientId: string; startsAt: string; status: string; serviceName: string; professionalName: string; durationMin: number; priceCents: number;
};
type Message = {
  id: string; clientId: string; kind: string; body: string; channel: string; sentAt: string; reply: string | null; appointmentId: string | null;
};
type Campaign = { id: string; name: string; segment: string; message: string; sentAt: string | null; recipients: number };
type Dashboard = {
  shop: { id: string; name: string; timezone: string } | null;
  settings: Settings; clients: Client[]; services: Service[]; professionals: Professional[];
  appointments: Appointment[]; messages: Message[]; campaigns: Campaign[];
};

const TABS = ["Agenda", "Clientes", "Automações", "Campanhas", "Mensagens", "Cadastros"] as const;
type Tab = typeof TABS[number];

const KIND_LABEL: Record<string, string> = { lembrete: "Lembrete", retorno: "Convite de retorno", aniversario: "Aniversário", campanha: "Campanha" };
const STATUS_LABEL: Record<string, string> = { agendado: "Agendado", confirmado: "Confirmado", concluido: "Concluído", cancelado: "Cancelado", faltou: "Faltou" };
const REPLY_LABEL: Record<string, string> = { confirmar: "Cliente confirmou", cancelar: "Cliente cancelou", parar: "Cliente pediu para não receber mais" };
const SEGMENTS = [
  { value: "todos", label: "Todos os clientes" },
  { value: "inativos", label: "Inativos (mais de 30 dias sem vir)" },
  { value: "frequentes", label: "Frequentes (3+ visitas em 90 dias)" },
  { value: "aniversariantes_mes", label: "Aniversariantes do mês" },
];

const TZ = "America/Sao_Paulo";
const dateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const phoneView = (p: string) => p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p;

export default function Painel() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [status, setStatus] = useState<"carregando" | "login" | "ok" | "erro">("carregando");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("Agenda");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const res = await fetch("/api/painel", { cache: "no-store" });
    if (res.status === 401) return setStatus("login");
    const body = await res.json().catch(() => null) as (Dashboard & { error?: string }) | null;
    if (!res.ok) { setError(body?.error ?? "Não foi possível carregar o painel."); return setStatus("erro"); }
    setData(body); setNow(Date.now()); setStatus(body ? "ok" : "erro");
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // Com o painel aberto, o CRM roda a cada minuto.
    const timer = setInterval(load, 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);

  async function act(payload: Record<string, unknown>, success?: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const before = data?.messages?.length ?? 0;
      const res = await fetch("/api/painel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await res.json().catch(() => null) as (Dashboard & { error?: string }) | null;
      if (!res.ok) { setError(body?.error ?? "Tente novamente."); return false; }
      setData(body); setNow(Date.now());
      const fresh = (body?.messages?.length ?? 0) - before;
      setNotice([success, fresh > 0 ? `${fresh} mensage${fresh > 1 ? "ns" : "m"} enviada${fresh > 1 ? "s" : ""} pelo CRM.` : ""].filter(Boolean).join(" "));
      return true;
    } finally {
      setBusy(false);
    }
  }

  if (status === "carregando") return <Shell><p className="muted">Carregando…</p></Shell>;
  if (status === "login") {
    return <Shell><section className="card narrow">
      <h1>Painel da barbearia</h1>
      <p className="muted">Entre para gerenciar agenda, clientes e o CRM da sua barbearia.</p>
      <a className="btn" href="/signin-with-chatgpt?return_to=/painel">Entrar</a>
    </section></Shell>;
  }
  if (status === "erro" || !data) return <Shell><p className="alert">{error}</p></Shell>;

  if (!data.shop) {
    return <Shell><section className="card narrow">
      <h1>Cadastre sua barbearia</h1>
      <p className="muted">É o primeiro passo. Depois você pode carregar dados de exemplo para ver o CRM funcionando.</p>
      <form onSubmit={(e) => { e.preventDefault(); act({ action: "criar_barbearia", name: field(e, "name") }); }}>
        <label>Nome da barbearia<input name="name" required maxLength={80} placeholder="Ex.: Barbearia do Caio" /></label>
        <button className="btn" disabled={busy}>Criar barbearia</button>
      </form>
      {error && <p className="alert">{error}</p>}
    </section></Shell>;
  }

  const clientName = (id: string) => data.clients.find((c) => c.id === id)?.name ?? "Cliente";

  return <Shell shopName={data.shop.name}>
    <div className="toolbar">
      <nav className="tabs" aria-label="Seções do painel">
        {TABS.map((t) => <button key={t} type="button" className={t === tab ? "active" : ""} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}
      </nav>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => act({ action: "rodar_crm" }, "CRM verificado.")}>Rodar CRM agora</button>
    </div>
    <p className="simulated">Modo simulado: as mensagens são registradas aqui, mas ainda não são enviadas por WhatsApp.</p>
    {error && <p className="alert" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}

    {data.clients.length === 0 && <section className="card">
      <h2>Comece com dados de exemplo</h2>
      <p className="muted">Cria serviços, profissionais e 5 clientes com histórico: um com horário daqui a 20 minutos (lembrete), um que já devia ter voltado (convite de retorno), um aniversariante, um inativo e um que não autorizou mensagens.</p>
      <button className="btn" type="button" disabled={busy} onClick={() => act({ action: "dados_exemplo" }, "Dados de exemplo criados.")}>Carregar dados de exemplo</button>
    </section>}

    {tab === "Agenda" && <Agenda data={data} now={now} busy={busy} act={act} clientName={clientName} />}
    {tab === "Clientes" && <Clients data={data} busy={busy} act={act} />}
    {tab === "Automações" && <Automations key={JSON.stringify(data.settings)} settings={data.settings} busy={busy} act={act} />}
    {tab === "Campanhas" && <Campaigns data={data} busy={busy} act={act} />}
    {tab === "Mensagens" && <Messages data={data} busy={busy} act={act} clientName={clientName} />}
    {tab === "Cadastros" && <Registry data={data} busy={busy} act={act} />}
  </Shell>;
}

type Act = (payload: Record<string, unknown>, success?: string) => Promise<boolean>;

function field(e: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(e.currentTarget).get(name) ?? "").trim();
}

function Shell({ children, shopName }: { children: ReactNode; shopName?: string }) {
  return <div className="painel">
    <header className="painel-head"><div className="painel-wrap">
      <Link href="/" aria-label="Barbermark, site"><img src="/logo-green.png" alt="Barbermark" width={130} /></Link>
      {shopName && <span className="shop">{shopName}</span>}
    </div></header>
    <main className="painel-wrap">{children}</main>
  </div>;
}

function Agenda({ data, now, busy, act, clientName }: { data: Dashboard; now: number; busy: boolean; act: Act; clientName: (id: string) => string }) {
  const upcoming = data.appointments.filter((a) => Date.parse(a.startsAt) >= now - 3 * 3_600_000 && a.status !== "concluido");
  const recent = data.appointments.filter((a) => !upcoming.includes(a)).slice(-15).reverse();
  const ready = data.clients.length && data.services.length && data.professionals.length;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const local = field(e, "startsAt");
    const ok = await act({
      action: "novo_agendamento", clientId: field(e, "clientId"), serviceId: field(e, "serviceId"),
      professionalId: field(e, "professionalId"), startsAt: new Date(local).toISOString(),
    }, "Horário marcado.");
    if (ok) form.reset();
  }

  return <div className="grid">
    <section className="card">
      <h2>Próximos atendimentos</h2>
      {upcoming.length === 0 ? <p className="muted">Nenhum horário marcado.</p> : <ul className="list">
        {upcoming.map((a) => <li key={a.id}>
          <div><b>{dateTime(a.startsAt)}</b> · {clientName(a.clientId)}<br />
            <small className="muted">{a.serviceName} com {a.professionalName} · {money(a.priceCents)}</small></div>
          <div className="row-actions">
            <span className={`tag ${a.status}`}>{STATUS_LABEL[a.status]}</span>
            {(a.status === "agendado" || a.status === "confirmado") && <>
              <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "status_agendamento", appointmentId: a.id, status: "concluido" }, "Atendimento concluído.")}>Concluir</button>
              <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "status_agendamento", appointmentId: a.id, status: "faltou" })}>Faltou</button>
              <button type="button" className="mini danger" disabled={busy} onClick={() => act({ action: "status_agendamento", appointmentId: a.id, status: "cancelado" })}>Cancelar</button>
            </>}
          </div>
        </li>)}
      </ul>}
      {recent.length > 0 && <><h3>Histórico recente</h3><ul className="list compact">
        {recent.map((a) => <li key={a.id}><span>{dateTime(a.startsAt)} · {clientName(a.clientId)} · {a.serviceName}</span><span className={`tag ${a.status}`}>{STATUS_LABEL[a.status]}</span></li>)}
      </ul></>}
    </section>
    <section className="card">
      <h2>Marcar horário</h2>
      {!ready ? <p className="muted">Cadastre ao menos um cliente, um serviço e um profissional.</p> : <form onSubmit={submit}>
        <label>Cliente<select name="clientId" required>{data.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Serviço<select name="serviceId" required>{data.services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min · {money(s.priceCents)}</option>)}</select></label>
        <label>Profissional<select name="professionalId" required>{data.professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Data e hora<input type="datetime-local" name="startsAt" required /></label>
        <button className="btn" disabled={busy}>Marcar</button>
      </form>}
    </section>
  </div>;
}

function Clients({ data, busy, act }: { data: Dashboard; busy: boolean; act: Act }) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const ok = await act({
      action: "novo_cliente", name: field(e, "name"), phone: field(e, "phone"), birthday: field(e, "birthday"),
      consent: new FormData(form).get("consent") === "on",
    }, "Cliente cadastrado.");
    if (ok) form.reset();
  }
  return <div className="grid">
    <section className="card">
      <h2>Clientes ({data.clients.length})</h2>
      <ul className="list">
        {data.clients.map((c) => <li key={c.id}>
          <div><b>{c.name}</b> · <small>{phoneView(c.phone)}</small><br />
            <small className="muted">
              {c.visits} visita{c.visits === 1 ? "" : "s"}
              {c.lastVisit && ` · última em ${date(c.lastVisit)}`}
              {c.intervalDays && ` · costuma voltar a cada ${c.intervalDays} dias`}
              {c.returnDueAt && ` · convite previsto para ${date(c.returnDueAt)}`}
              {c.birthday && ` · aniversário ${c.birthday.slice(8, 10)}/${c.birthday.slice(5, 7)}`}
            </small></div>
          <div className="row-actions">
            {c.optedOutAt ? <span className="tag cancelado">Pediu para sair</span>
              : c.consent ? <span className="tag confirmado">Recebe mensagens</span>
              : <span className="tag faltou">Sem autorização</span>}
            <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "autorizacao_cliente", clientId: c.id, consent: !(c.consent && !c.optedOutAt) })}>
              {c.consent && !c.optedOutAt ? "Remover autorização" : "Registrar autorização"}
            </button>
          </div>
        </li>)}
      </ul>
    </section>
    <section className="card">
      <h2>Novo cliente</h2>
      <form onSubmit={submit}>
        <label>Nome<input name="name" required maxLength={120} /></label>
        <label>WhatsApp com DDD<input name="phone" required inputMode="tel" placeholder="(11) 99999-9999" /></label>
        <label>Data de nascimento (opcional)<input type="date" name="birthday" /></label>
        <label className="check"><input type="checkbox" name="consent" /> O cliente autorizou receber mensagens da barbearia</label>
        <button className="btn" disabled={busy}>Cadastrar</button>
      </form>
    </section>
  </div>;
}

function Automations({ settings, busy, act }: { settings: Settings; busy: boolean; act: Act }) {
  const [form, setForm] = useState(settings);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm((f) => ({ ...f, [key]: value }));
  const vars = "Use {nome}, {barbearia}, {horario}, {servico}, {profissional} e {desconto}.";

  return <form className="automations" onSubmit={(e) => { e.preventDefault(); act({ action: "salvar_config", ...form }, "Automações salvas."); }}>
    <Rule title="Lembrete antes do horário" on={form.reminderEnabled} toggle={(v) => set("reminderEnabled", v)}
      text="Envia um lembrete antes do atendimento e pede confirmação. A resposta do cliente confirma ou cancela o horário.">
      <label>Minutos antes<input type="number" min={5} max={240} value={form.reminderMinutes} onChange={(e) => set("reminderMinutes", Number(e.target.value))} /></label>
      <label>Mensagem<textarea rows={3} value={form.reminderTemplate} onChange={(e) => set("reminderTemplate", e.target.value)} /></label>
    </Rule>
    <Rule title="Convite para voltar" on={form.returnEnabled} toggle={(v) => set("returnEnabled", v)}
      text="Calcula de quanto em quanto tempo cada cliente costuma voltar. Se passar desse intervalo mais a carência e ele não tiver horário marcado, envia o convite.">
      <div className="pair">
        <label>Dias de carência<input type="number" min={0} max={30} value={form.returnGraceDays} onChange={(e) => set("returnGraceDays", Number(e.target.value))} /></label>
        <label>Mínimo de visitas para calcular<input type="number" min={2} max={10} value={form.returnMinVisits} onChange={(e) => set("returnMinVisits", Number(e.target.value))} /></label>
      </div>
      <label>Mensagem<textarea rows={3} value={form.returnTemplate} onChange={(e) => set("returnTemplate", e.target.value)} /></label>
    </Rule>
    <Rule title="Parabéns com desconto" on={form.birthdayEnabled} toggle={(v) => set("birthdayEnabled", v)}
      text="No dia do aniversário, a partir das 9h, envia os parabéns com o desconto definido.">
      <label>Desconto<input value={form.birthdayDiscount} maxLength={40} onChange={(e) => set("birthdayDiscount", e.target.value)} /></label>
      <label>Mensagem<textarea rows={3} value={form.birthdayTemplate} onChange={(e) => set("birthdayTemplate", e.target.value)} /></label>
    </Rule>
    <p className="muted small">{vars} Mensagens só vão para clientes que autorizaram contato.</p>
    <button className="btn" disabled={busy}>Salvar automações</button>
  </form>;
}

function Rule({ title, text, on, toggle, children }: { title: string; text: string; on: boolean; toggle: (v: boolean) => void; children: ReactNode }) {
  return <section className={`card rule ${on ? "" : "off"}`}>
    <div className="rule-head">
      <div><h2>{title}</h2><p className="muted">{text}</p></div>
      <label className="switch"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /><span>{on ? "Ligado" : "Desligado"}</span></label>
    </div>
    {children}
  </section>;
}

function Campaigns({ data, busy, act }: { data: Dashboard; busy: boolean; act: Act }) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (await act({ action: "nova_campanha", name: field(e, "name"), message: field(e, "message"), segment: field(e, "segment") }, "Campanha enviada.")) form.reset();
  }
  return <div className="grid">
    <section className="card">
      <h2>Nova campanha</h2>
      <form onSubmit={submit}>
        <label>Nome interno<input name="name" required maxLength={80} placeholder="Ex.: Combo da semana" /></label>
        <label>Para quem<select name="segment">{SEGMENTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
        <label>Mensagem<textarea name="message" rows={4} required maxLength={600} defaultValue="Oi, {nome}! Essa semana tem condição especial de corte + barba na {barbearia}. Quer aproveitar?" /></label>
        <p className="muted small">Só recebe quem autorizou contato. Cada cliente recebe a campanha uma única vez.</p>
        <button className="btn" disabled={busy}>Enviar campanha</button>
      </form>
    </section>
    <section className="card">
      <h2>Campanhas enviadas</h2>
      {data.campaigns.length === 0 ? <p className="muted">Nenhuma campanha ainda.</p> : <ul className="list">
        {data.campaigns.map((c) => <li key={c.id}><div><b>{c.name}</b><br /><small className="muted">{SEGMENTS.find((s) => s.value === c.segment)?.label} · {c.sentAt ? dateTime(c.sentAt) : "—"}</small></div>
          <span className="tag confirmado">{c.recipients} cliente{c.recipients === 1 ? "" : "s"}</span></li>)}
      </ul>}
    </section>
  </div>;
}

function Messages({ data, busy, act, clientName }: { data: Dashboard; busy: boolean; act: Act; clientName: (id: string) => string }) {
  return <section className="card">
    <h2>Mensagens do CRM</h2>
    <p className="muted small">Para testar, simule a resposta do cliente. Confirmar ou cancelar atualiza o horário, e “parar” remove o cliente das próximas mensagens.</p>
    {data.messages.length === 0 ? <p className="muted">Nenhuma mensagem enviada ainda.</p> : <ul className="messages">
      {data.messages.map((m) => <li key={m.id}>
        <div className="msg-head"><span className={`kind ${m.kind}`}>{KIND_LABEL[m.kind] ?? m.kind}</span><b>{clientName(m.clientId)}</b><small className="muted">{dateTime(m.sentAt)} · {m.channel}</small></div>
        <p className="bubble">{m.body}</p>
        {m.reply ? <p className="reply">↳ {REPLY_LABEL[m.reply]}</p> : <div className="row-actions">
          {m.appointmentId && <>
            <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: m.id, reply: "confirmar" }, "Horário confirmado.")}>Simular “SIM”</button>
            <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: m.id, reply: "cancelar" }, "Horário cancelado.")}>Simular “NÃO”</button>
          </>}
          <button type="button" className="mini" disabled={busy} onClick={() => act({ action: "responder", messageId: m.id, reply: "parar" })}>Simular “parar”</button>
        </div>}
      </li>)}
    </ul>}
  </section>;
}

function Registry({ data, busy, act }: { data: Dashboard; busy: boolean; act: Act }) {
  return <div className="grid">
    <section className="card">
      <h2>Serviços</h2>
      <ul className="list compact">{data.services.map((s) => <li key={s.id}><span>{s.name}</span><span className="muted">{s.durationMin} min · {money(s.priceCents)}</span></li>)}</ul>
      <form onSubmit={async (e) => {
        e.preventDefault(); const form = e.currentTarget;
        const price = Math.round(Number(field(e, "price").replace(",", ".")) * 100);
        if (await act({ action: "novo_servico", name: field(e, "name"), durationMin: Number(field(e, "duration")), priceCents: price }, "Serviço cadastrado.")) form.reset();
      }}>
        <label>Nome<input name="name" required maxLength={80} /></label>
        <div className="pair">
          <label>Duração (min)<input name="duration" type="number" min={5} max={480} defaultValue={30} required /></label>
          <label>Preço (R$)<input name="price" inputMode="decimal" required placeholder="50,00" pattern="\d+([,.]\d{1,2})?" /></label>
        </div>
        <button className="btn" disabled={busy}>Adicionar serviço</button>
      </form>
    </section>
    <section className="card">
      <h2>Profissionais</h2>
      <ul className="list compact">{data.professionals.map((p) => <li key={p.id}><span>{p.name}</span></li>)}</ul>
      <form onSubmit={async (e) => {
        e.preventDefault(); const form = e.currentTarget;
        if (await act({ action: "novo_profissional", name: field(e, "name") }, "Profissional cadastrado.")) form.reset();
      }}>
        <label>Nome<input name="name" required maxLength={80} /></label>
        <button className="btn" disabled={busy}>Adicionar profissional</button>
      </form>
    </section>
  </div>;
}
