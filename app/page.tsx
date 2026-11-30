"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { sendLeadEmail } from "../lib/lead-email";
import { revenues } from "../lib/lead-fields";
import { Effects, Icon } from "./effects";
import "./motion.css";

const sections = [["Sistema", "sistema"], ["CRM", "crm"], ["Recursos", "recursos"], ["Indicadores", "indicadores"], ["Tempo real", "tempo-real"], ["Planos", "planos"]];
const people = ["Caio", "Lucas", "Rafael", "Marcos"];
const services = ["Corte", "Corte + barba", "Barba", "Corte"];
const panels = [
  { name: "Faturamento", value: "R$ 12.460", detail: "Receita ilustrativa do mês", points: [26, 41, 36, 59, 51, 78, 67, 91, 86, 100] },
  { name: "Atendimentos", value: "184", detail: "Atendimentos ilustrativos no mês", points: [38, 45, 38, 63, 60, 83, 78, 90, 85, 100] },
  { name: "Ticket médio", value: "R$ 68", detail: "Valor ilustrativo por atendimento", points: [38, 57, 55, 71, 75, 79, 74, 92, 87, 100] },
  { name: "Retorno de clientes", value: "72%", detail: "Taxa ilustrativa de retorno", points: [42, 48, 53, 57, 69, 66, 79, 86, 82, 100] },
];
const yesNo = [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }];

const automations = [
  {
    trigger: "30 MIN ANTES DO CORTE",
    title: "Confirmação de horário",
    detail: "Trinta minutos antes do horário, o CRM envia um lembrete e pede a confirmação do cliente.",
    message: "Oi, Caio! Seu agendamento é daqui a 30 minutos. Podemos confirmar seu horário?",
  },
  {
    trigger: "2 DIAS DEPOIS DO RETORNO ESPERADO",
    title: "Convite para voltar",
    detail: "O CRM identifica o intervalo habitual entre cortes. Se o cliente costuma voltar a cada 14 dias e ainda não reservou, o convite sai no 16º dia.",
    message: "Oi, Caio! Que tal marcar seu próximo corte? Dá uma olhada nos horários disponíveis.",
  },
  {
    trigger: "NO ANIVERSÁRIO",
    title: "Parabéns com desconto",
    detail: "Com a data de nascimento cadastrada, o CRM envia os parabéns e inclui o desconto configurado pela barbearia.",
    message: "Parabéns, Caio! Seu presente é um desconto no próximo corte. Bora reservar?",
  },
  {
    trigger: "QUANDO HOUVER UMA CAMPANHA",
    title: "Promoções da barbearia",
    detail: "A barbearia define a oferta e escolhe para quais clientes quer enviar a campanha.",
    message: "Oi, Caio! Tem uma condição especial de corte + barba essa semana. Quer aproveitar?",
  },
];

const capabilities = [
  { name: "Agenda e agendamento online", description: "O cliente escolhe serviço, profissional e horário pelo app e, se quiser, anexa uma foto do corte ou do risquinho que deseja. A equipe vê tudo na mesma agenda." },
  { name: "Caixa e comandas", description: "Abra a comanda a partir da reserva, lance serviços e produtos, registre pagamentos e acompanhe o fechamento do dia." },
  { name: "Comissões da equipe", description: "Configure regras por profissional, serviço, produto ou plano e confira os valores devidos no fechamento." },
  { name: "Estoque e venda de produtos", description: "Cadastre produtos, registre entradas e saídas e acompanhe o saldo conforme as vendas são lançadas." },
  { name: "Clube de assinaturas", description: "Crie planos recorrentes, acompanhe cobranças e frequência de uso e confira a situação dos assinantes antes da reserva." },
  { name: "Financeiro e rentabilidade", description: "Acompanhe entradas, despesas, projeção mensal e margem por serviço ou produto para entender onde a operação rende mais." },
  { name: "Histórico e indicadores", description: "Consulte o histórico de cada cliente e acompanhe retenção, frequência, ticket médio e desempenho por profissional." },
  { name: "App para cliente e equipe", description: "O cliente reserva pelo celular. Caixa e gestão têm visões próprias para tocar a operação e acompanhar os resultados." },
];


function Logo({ width }: { width: number }) {
  return <img className="logo" src="/logo-green.png" alt="Barbermark" width={width} />;
}

const HOURS = ["09:00", "10:00", "11:00", "12:00"];
const START = HOURS.flatMap((_, row) => services.map((_, col) => ((row + col) % 4 === 3 ? -1 : (row + col) % 4)));
const commands = [
  { n: "024", service: "Corte + barba", value: "R$ 90,00" },
  { n: "025", service: "Corte", value: "R$ 50,00" },
  { n: "026", service: "Barba + sobrancelha", value: "R$ 55,00" },
];

/** Repete uma ação em intervalo. Roda também com "reduzir movimento" ligado:
 *  aí só os efeitos visuais ficam discretos (ver motion.css), o conteúdo continua mudando. */
function useTicker(ms: number, fn: () => void) {
  const saved = useRef(fn);
  useEffect(() => { saved.current = fn; });
  useEffect(() => {
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

function Agenda() {
  // Slots: -1 livre; 0..3 tipo de serviço. A agenda vai sendo preenchida e liberada sozinha.
  const [slots, setSlots] = useState(START);
  const [fresh, setFresh] = useState(-1);
  const [cmd, setCmd] = useState(0);
  useTicker(2300, () => {
    const next = [...slots];
    const free = next.flatMap((v, i) => (v === -1 ? [i] : []));
    const busy = next.flatMap((v, i) => (v !== -1 ? [i] : []));
    const fill = free.length > 1 && (busy.length < 11 || Math.random() < 0.5);
    const pool = fill ? free : busy;
    const i = pool[Math.floor(Math.random() * pool.length)];
    next[i] = fill ? Math.floor(Math.random() * 4) : -1;
    setSlots(next);
    setFresh(fill ? i : -1);
  });
  useTicker(4200, () => setCmd((c) => (c + 1) % commands.length));
  const occupancy = Math.round((slots.filter((v) => v !== -1).length / slots.length) * 100);
  const c = commands[cmd];

  return <div className="hero-art" aria-label="Prévia ilustrativa da agenda Barbermark">
    <span className="app-badge"><i className="live-dot" /> APLICATIVO DE GESTÃO</span>
    <div className="hero-shape"><img src="/symbol-green.png" alt="" /></div>
    <div className="calendar visual">
      <div className="visual-head"><b>Agenda da barbearia</b><small>AO VIVO · EXEMPLO</small></div>
      <div className="calendar-grid">
        <span></span>{people.map((name) => <b key={name}>{name}</b>)}
        {HOURS.map((hour, row) => [
          <small key={hour}>{hour}</small>,
          ...people.map((_, col) => {
            const i = row * 4 + col;
            const v = slots[i];
            return <span className={(v === -1 ? "slot empty" : "slot shade" + ((row * 2 + col) % 4)) + (i === fresh ? " fresh" : "")} key={hour + col}>{v === -1 ? "Livre" : services[v]}</span>;
          }),
        ])}
      </div>
    </div>
    <div className="floating gauge visual"><b>Ocupação</b><div className="arc" style={{ ["--p" as string]: occupancy }}></div><strong>{occupancy}%</strong></div>
    <div className="floating command visual"><div className="swap" key={c.n}><b>Comanda {c.n}</b><small>{c.service}</small><strong>{c.value}</strong></div></div>
  </div>;
}

type ChatLine = { from: "crm" | "cliente" | "agenda"; text: string; photo?: boolean };

/** Foto de referência ilustrativa (desenho de um corte com risquinho). */
function RefPhoto({ size = 64 }: { size?: number }) {
  return <svg className="ref-photo" viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Foto de referência do risquinho">
    <rect width="64" height="64" rx="10" fill="#1a2116" />
    <path d="M20 54c0-6 3-9 6-11-4-3-7-8-7-15 0-10 7-17 15-17s15 6 15 15c0 3-1 5-2 7l3 5-4 1c0 4-2 6-5 6h-3l-1 9z" fill="#2c3527" />
    <path d="M21 26c2-9 8-14 14-14 7 0 13 5 14 12-6-3-12-4-18-3-4 1-7 3-10 5z" fill="#0c100a" />
    <path d="M24 30c5-4 10-5 15-4M25 34l6-3" stroke="#a3f910" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  </svg>;
}
const chats: { name: string; phone: string; tag: string; time: string; lines: ChatLine[] }[] = [
  { name: "Caio Ribeiro", phone: "(11) 98764-2210", tag: "Lembrete", time: "15:00", lines: [
    { from: "crm", text: "Oi, Caio! Seu horário é hoje às 15h30, corte + barba com o Lucas. Podemos confirmar?" },
    { from: "cliente", text: "Sim, confirmado. Tô chegando" },
    { from: "agenda", text: "Horário confirmado na agenda" },
  ] },
  { name: "Pedro Almeida", phone: "(11) 97731-4482", tag: "Retorno", time: "10:12", lines: [
    { from: "crm", text: "Oi, Pedro! Já faz 16 dias desde o seu último corte. Quer marcar o próximo?" },
    { from: "cliente", text: "Bora! Tem sábado de manhã?" },
    { from: "crm", text: "Tem sim: 9h, 10h ou 11h30. Qual fica melhor?" },
    { from: "cliente", text: "10h. Quero fazer esse risquinho aqui", photo: true },
    { from: "agenda", text: "Agendado: sábado, 10h · foto de referência anexada" },
  ] },
  { name: "Marcos Souza", phone: "(21) 99820-1175", tag: "Aniversário", time: "09:00", lines: [
    { from: "crm", text: "Parabéns, Marcos! Seu presente é 15% de desconto no próximo corte. Bora reservar?" },
    { from: "cliente", text: "Valeu demais! Quinta às 18h dá?" },
    { from: "agenda", text: "Agendado: quinta, 18h · desconto de aniversário aplicado" },
  ] },
  { name: "Rafael Costa", phone: "(31) 98455-0391", tag: "Promoção", time: "Ontem", lines: [
    { from: "crm", text: "Oi, Rafael! Essa semana o corte + barba sai por R$ 75. Quer aproveitar?" },
    { from: "cliente", text: "Quero sim, sexta depois do almoço" },
    { from: "agenda", text: "Agendado: sexta, 14h · promoção da semana" },
  ] },
];

function CrmInbox() {
  const [chat, setChat] = useState(0);
  const [shown, setShown] = useState(1);
  const [typing, setTyping] = useState(false);
  const [rest, setRest] = useState(0);
  const lines = chats[chat].lines;
  useTicker(1100, () => {
    if (shown < lines.length) {
      if (!typing) { setTyping(true); return; }
      setTyping(false); setShown(shown + 1); return;
    }
    if (rest < 2) { setRest(rest + 1); return; }
    setRest(0); setShown(1); setChat((chat + 1) % chats.length);
  });
  const pick = (i: number) => { setChat(i); setShown(1); setTyping(false); setRest(0); };
  const list = useRef<HTMLElement>(null);
  // No celular, as conversas viram uma faixa com rolagem lateral: mantém a ativa à vista.
  useEffect(() => {
    const el = list.current;
    const active = el?.querySelector<HTMLElement>("button.on");
    if (!el || !active || el.scrollWidth <= el.clientWidth) return;
    el.scrollTo({ left: active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
  }, [chat]);
  const next = lines[shown];
  const initials = (n: string) => n.split(" ").map((w) => w[0]).slice(0, 2).join("");

  return <div className="inbox glow" data-reveal aria-label="Prévia ilustrativa das conversas do CRM pelo WhatsApp">
    <aside className="inbox-list" ref={list}>
      <div className="inbox-head"><b>Conversas</b><small><i className="live-dot" /> WhatsApp conectado</small></div>
      {chats.map((c, i) => <button type="button" key={c.name} className={i === chat ? "on" : ""} onClick={() => pick(i)}>
        <span className="avatar">{initials(c.name)}</span>
        <span className="who"><b>{c.name}</b><small>{c.lines[i === chat ? Math.min(shown, c.lines.length) - 1 : c.lines.length - 1].text}</small></span>
        <span className="meta"><small>{c.time}</small><em>{c.tag}</em></span>
      </button>)}
    </aside>
    <div className="inbox-chat">
      <div className="chat-top"><span className="avatar">{initials(chats[chat].name)}</span><div><b>{chats[chat].name}</b><small>{chats[chat].phone} · WhatsApp · {chats[chat].tag.toLowerCase()} automático</small></div></div>
      <div className="chat-body" key={chat}>
        {lines.slice(0, shown).map((l, i) => <p key={i} className={"msg " + l.from + (l.photo ? " with-photo" : "")}>{l.photo && <RefPhoto size={120} />}{l.from === "agenda" && <Icon name="calendar" />}{l.text}</p>)}
        {typing && next && <p className={"msg typing-msg " + next.from} aria-hidden="true"><i /><i /><i /></p>}
      </div>
      <div className="chat-input"><span>Mensagem automática do CRM</span><Icon name="bolt" /></div>
    </div>
  </div>;
}

const times = ["14:30", "15:30", "16:00"];
function Phone() {
  const [pick, setPick] = useState(1);
  useTicker(2800, () => setPick((p) => (p + 1) % times.length));
  return <div className="phone-scene" aria-label="Prévia ilustrativa do agendamento" data-reveal>
    <div className="phone">
      <div className="notch"></div><div className="phone-top"><img src="/symbol-green.png" alt="" /> Barbermark</div>
      <small>NOVO AGENDAMENTO</small><h3>Marcar corte</h3>
      <div className="phone-card"><small>SERVIÇO</small><b>Corte + barba</b><span>45 min · R$ 90,00</span></div>
      <div className="phone-card"><small>PROFISSIONAL</small><b>Caio</b><span>Escolha o horário</span></div>
      <div className="phone-card ref-card"><RefPhoto size={38} /><div><small>FOTO DE REFERÊNCIA</small><b>risquinho.jpg</b><span>Opcional · o barbeiro vê no horário</span></div></div>
      <div className="timechips">{times.map((t, i) => <span key={t} className={i === pick ? "on" : ""}>{t}</span>)}</div>
      <div className="phone-cta">Confirmar horário</div>
    </div>
    <div className="phone-float visual" key={pick}><span><Icon name="check" /></span><div><b>Horário confirmado</b><small>Sexta, às {times[pick].replace(":", "h")}</small></div></div>
    <small className="scene-note">Prévia ilustrativa do app</small>
  </div>;
}

function Dashboard({ active, change }: { active: number; change: (value: number) => void }) {
  const item = panels[active];
  const [paused, setPaused] = useState(false);
  useTicker(4500, () => { if (!paused) change((active + 1) % panels.length); });
  return <div className="dashboard-scene" data-reveal onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)}>
    <div className="visual dashboard glow" aria-live="polite">
      <div className="visual-head"><b>Painel de gestão</b><small>EXEMPLO</small></div>
      <div className="dash-metric swap" key={item.name}><small>{item.name}</small><strong>{item.value}</strong><span>{item.detail}</span></div>
      <div className="chart" aria-hidden="true">{item.points.map((point, i) => <i key={i} style={{ height: point + "%" }} />)}</div>
      <div className="chart-labels"><span>Início do mês</span><span>Hoje</span></div>
    </div>
    <div className="dots" aria-label="Prévias dos indicadores">{panels.map((panel, i) => <button key={panel.name} className={i === active ? "active" : ""} type="button" aria-label={"Ver " + panel.name.toLowerCase()} aria-pressed={i === active} onClick={() => change(i)} />)}</div>
  </div>;
}

function Options({ name, title, options }: { name: string; title: string; options: readonly { value: string; label: string }[] }) {
  return <fieldset><legend>{title}</legend><div className={name === "revenue" ? "options" : "options inline"}>
    {options.map((option) => <label className="choice" key={option.value}><input type="radio" name={name} value={option.value} required /><span>{option.label}</span></label>)}
  </div></fieldset>;
}

export default function Home() {
  const [active, setActive] = useState(0);
  const [step, setStep] = useState(1);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const lead = useRef<HTMLDialogElement>(null);
  const privacy = useRef<HTMLDialogElement>(null);
  const secondTitle = useRef<HTMLHeadingElement>(null);
  const requestId = useRef("");
  const inFlight = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  function openLead() {
    if (!requestId.current) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
      requestId.current = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
    }
    lead.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (step === 1) {
      setStep(2);
      requestAnimationFrame(() => secondTitle.current?.focus());
      return;
    }
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.botcheck) return;
    delete fields.botcheck;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, id: requestId.current }) });
      if (!res.ok) {
        const result = await res.json().catch(() => null);
        const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
          ? result.error
          : "Tente novamente.";
        throw new Error(message);
      }
      try {
        await sendLeadEmail(fields, requestId.current);
      } catch {
        throw new Error("Seus dados foram registrados. Não conseguimos confirmar o aviso por e-mail. Tente enviar novamente.");
      }
      setSaved(true);
      form.current?.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Tente novamente.");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function backdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) event.currentTarget.close();
  }

  const cta = (label: string) => <button type="button" className="cta" onClick={openLead}>{label}</button>;

  return <>
    <Effects />
    <header className="header"><div className="wrap nav">
      <a href="#sistema" aria-label="Barbermark, início"><Logo width={150} /></a>
      <nav aria-label="Menu principal">{sections.map(([name, id]) => <a key={id} href={"#" + id}>{name}</a>)}</nav>
      {cta("Conhecer a Barbermark")}
    </div></header>
    <main>
      <section id="sistema" className="hero"><div className="wrap columns">
        <div className="hero-copy intro">
          <Logo width={244} />
          <h1>Da agenda ao caixa. <em>Do primeiro corte ao próximo.</em></h1>
          <p>A Barbermark está desenvolvendo um app para reunir agenda, caixa e gestão com um CRM que acompanha o ritmo de cada cliente.</p>
          {cta("Quero conhecer o sistema")}
          <div className="proof"><span className="bubbles" aria-hidden="true"><i><Icon name="calendar" /></i><i><Icon name="bolt" /></i><i><Icon name="chat" /></i></span><span><b>Agenda, caixa e CRM</b> no mesmo app</span></div>
        </div>
        <Agenda />
      </div></section>
      <section id="crm" className="feature crm-section"><div className="wrap">
        <div className="section-intro" data-reveal>
          <span className="eyebrow">CRM Barbermark</span>
          <h2>O horário foi marcado. <em>O relacionamento continua.</em></h2>
          <p>O CRM da Barbermark foi pensado para enviar a mensagem certa em cada etapa, da confirmação do corte ao convite para voltar.</p>
          <small className="release-note">Automações previstas para o app · Mensagens ilustrativas</small>
        </div>
        <div className="crm-grid">
          {automations.map(({ trigger, title, detail, message }, index) => (
            <article className="crm-card glow" key={title} data-reveal style={{ ["--d" as string]: `${index * 90}ms` }}>
              <div className="crm-card-top"><span className="crm-number">0{index + 1}</span><span>{trigger}</span></div>
              <h3>{title}</h3>
              <p>{detail}</p>
              <blockquote><span className="typing" aria-hidden="true"><i /><i /><i /></span><span className="text">{message}</span></blockquote>
            </article>
          ))}
        </div>
        <div className="inbox-intro" data-reveal>
          <h3>Todas as conversas no mesmo lugar.</h3>
          <p>O CRM conversa com seus clientes pelo WhatsApp. Quando o cliente responde, a agenda já se atualiza: confirmou, remarcou ou reservou.</p>
          <small className="release-note">Prévia ilustrativa · conversas de exemplo</small>
        </div>
        <CrmInbox />
        <div className="section-action" data-reveal>{cta("Quero conhecer o CRM")}</div>
      </div></section>
      <section id="recursos" className="feature capabilities-section"><div className="wrap">
        <div className="section-intro" data-reveal>
          <span className="eyebrow">Gestão da barbearia</span>
          <h2>O que entra na operação, <em>do corte ao fechamento.</em></h2>
          <p>Recursos previstos para conectar o agendamento, o atendimento e a gestão em um só app.</p>
        </div>
        <div className="capability-grid">
          {capabilities.map(({ name, description }, index) => (
            <article className="capability-card glow" key={name} data-reveal style={{ ["--d" as string]: `${(index % 2) * 80 + Math.floor(index / 2) * 60}ms` }}>
              <span aria-hidden="true"><Icon name="check" /></span>
              <div><h3>{name}</h3><p>{description}</p></div>
            </article>
          ))}
        </div>
      </div></section>
      <section id="indicadores" className="feature tint"><div className="wrap columns">
        <Phone />
        <div className="copy" data-reveal>
          <span className="eyebrow">Indicadores de performance</span>
          <h2>Entenda o movimento da sua barbearia. <em>Decida com clareza.</em></h2>
          <p>Veja como seus clientes voltam, como a agenda está ocupada e onde vale ajustar a operação.</p>
          <ul><li>Identifique quem voltou e quem está há mais tempo sem marcar.</li><li>Acompanhe frequência, ocupação e ticket médio.</li><li>Encontre horários livres e oportunidades de retorno.</li></ul>
          {cta("Quero ver os indicadores")}
        </div>
      </div></section>
      <section id="tempo-real" className="feature"><div className="wrap columns">
        <div className="copy" data-reveal>
          <span className="eyebrow">Dados em tempo real</span>
          <h2>Decida com os <em>números da sua barbearia</em> na mão.</h2>
          <p>Visualize atendimentos, receitas e o movimento da equipe. Acompanhe o caminho de cada visita, da reserva à comanda.</p>
          {cta("Ver como funciona")}
        </div>
        <Dashboard active={active} change={setActive} />
      </div></section>
      <section id="planos" className="plans wrap">
        <div className="plan-card glow" data-reveal>
          <span className="eyebrow">Barbermark</span>
          <h2>Seu próximo passo para uma barbearia <em>mais organizada.</em></h2>
          <p>Converse com a equipe sobre a Barbermark e saiba como agenda, caixa e CRM se encaixam na rotina da sua barbearia.</p>
          {cta("Começar agora")}
        </div>
      </section>
    </main>
    <footer><div className="wrap footer">
      <a href="#sistema" aria-label="Barbermark, início"><Logo width={132} /></a>
      <nav aria-label="Menu do rodapé">{sections.map(([name, id]) => <a key={id} href={"#" + id}>{name}</a>)}<button type="button" onClick={() => privacy.current?.showModal()}>Privacidade</button><a href="/painel">Área da barbearia</a></nav>
      <small>© {new Date().getFullYear()} Barbermark</small>
    </div></footer>
    <dialog ref={lead} onClick={backdrop} className="modal" aria-labelledby="lead-title">
      <button className="close" aria-label="Fechar" type="button" onClick={() => lead.current?.close()}>×</button>
      {saved ? <div className="success" role="status"><span>✓</span><h2 id="lead-title">Recebemos seus dados</h2><p>Sua solicitação foi registrada. O WhatsApp informado será usado para o retorno.</p><button className="cta" onClick={() => lead.current?.close()}>Fechar</button></div> : <>
        <div className="lead-head"><span className="lead-label">● SOLICITAÇÃO DE CONTATO</span><h2 id="lead-title">Vamos conversar sobre sua barbearia</h2><p>Preencha os dados para conhecer a Barbermark.</p></div>
        <form onSubmit={submit} ref={form}>
          <input name="botcheck" type="checkbox" hidden tabIndex={-1} autoComplete="off" />
          <div hidden={step !== 1}>
            <label className="field">Nome completo<input name="name" placeholder="Como podemos te chamar?" minLength={2} maxLength={120} autoComplete="name" required /></label>
            <label className="field">Seu melhor e-mail<input name="email" placeholder="voce@suabarbearia.com" type="email" maxLength={200} autoComplete="email" required /></label>
            <label className="field">Seu WhatsApp com DDD<input name="phone" placeholder="(11) 99999-9999" type="tel" pattern={"\\(?[0-9]{2}\\)? ?[0-9]{4,5}-?[0-9]{4}"} title="Informe o número com DDD." minLength={10} maxLength={18} autoComplete="tel-national" required /></label>
            <label className="field">@ da barbearia no Instagram<input name="instagram" placeholder="@suabarbearia" pattern="@?[a-zA-Z0-9_.]{1,30}" maxLength={31} required /></label>
            <Options title="Faturamento mensal atual" name="revenue" options={revenues} />
          </div>
          {step === 2 && <>
            <h3 ref={secondTitle} tabIndex={-1} className="step-title">Sobre a sua barbearia</h3>
            <Options title="Você possui barbearia aberta?" name="open" options={yesNo} />
            <Options title="Sua barbearia tem CNPJ/MEI?" name="registration" options={yesNo} />
            <p className="privacy-note">Usamos esses dados para registrar e responder à sua solicitação de contato.</p>
          </>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="cta form-submit" type="submit" disabled={pending}>{pending ? "Enviando…" : step === 1 ? "Continuar" : "Quero conhecer a Barbermark"}</button>
          {step === 2 && <button className="back" type="button" onClick={() => setStep(1)}>Voltar</button>}
        </form>
      </>}
    </dialog>
    <dialog ref={privacy} onClick={backdrop} className="modal" aria-labelledby="privacy-title">
      <button className="close" aria-label="Fechar" type="button" onClick={() => privacy.current?.close()}>×</button>
      <h2 id="privacy-title">Privacidade</h2>
      <p>Os dados enviados pelo formulário são usados para registrar a solicitação e permitir que a equipe da Barbermark entre em contato sobre o sistema. O Web3Forms encaminha as respostas ao e-mail da equipe.</p>
      <button className="cta" type="button" onClick={() => privacy.current?.close()}>Entendi</button>
    </dialog>
  </>;
}
