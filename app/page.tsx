"use client";

import { useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { sendLeadEmail } from "../lib/lead-email";
import { revenues } from "../lib/lead-fields";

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
  { name: "Agenda e agendamento online", description: "O cliente escolhe serviço, profissional e horário pelo app. A equipe acompanha a disponibilidade e os atendimentos na mesma agenda." },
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

function Agenda() {
  return <div className="hero-art" aria-label="Prévia ilustrativa da agenda Barbermark">
    <span className="app-badge"><b>ϟ</b> APLICATIVO DE GESTÃO</span>
    <div className="hero-shape"><img src="/symbol-green.png" alt="" /></div>
    <div className="calendar visual">
      <div className="visual-head"><b>Agenda da barbearia</b><small>EXEMPLO</small></div>
      <div className="calendar-grid">
        <span></span>{people.map((name) => <b key={name}>{name}</b>)}
        {["09:00", "10:00", "11:00", "12:00"].map((hour, row) => [
          <small key={hour}>{hour}</small>,
          ...services.map((_, col) => <span className={((row + col) % 4 === 3) ? "slot empty" : "slot shade" + ((row * 2 + col) % 4)} key={hour + col}>{(row + col) % 4 === 3 ? "Livre" : services[(row + col) % 4]}</span>),
        ])}
      </div>
    </div>
    <div className="floating gauge visual"><b>Ocupação</b><div className="arc"></div><strong>72%</strong></div>
    <div className="floating command visual"><b>Comanda 024</b><small>Corte + barba</small><strong>R$ 90,00</strong></div>
  </div>;
}

function Phone() {
  return <div className="phone-scene" aria-label="Prévia ilustrativa do agendamento">
    <div className="phone">
      <div className="notch"></div><div className="phone-top"><img src="/symbol-green.png" alt="" /> Barbermark</div>
      <small>NOVO AGENDAMENTO</small><h3>Marcar corte</h3>
      <div className="phone-card"><small>SERVIÇO</small><b>Corte + barba</b><span>45 min · R$ 90,00</span></div>
      <div className="phone-card"><small>PROFISSIONAL</small><b>Caio</b><span>Escolha o horário</span></div>
      <div className="timechips"><span>14:30</span><b>15:30</b><span>16:00</span></div>
      <div className="phone-cta">Confirmar horário</div>
    </div>
    <div className="phone-float visual"><span>✓</span><div><b>Horário confirmado</b><small>Sexta, às 15h30</small></div></div>
    <small className="scene-note">Prévia ilustrativa do app</small>
  </div>;
}

function Dashboard({ active, change }: { active: number; change: (value: number) => void }) {
  const item = panels[active];
  return <div className="dashboard-scene">
    <div className="visual dashboard" aria-live="polite">
      <div className="visual-head"><b>Painel de gestão</b><small>EXEMPLO</small></div>
      <div className="dash-metric"><small>{item.name}</small><strong>{item.value}</strong><span>{item.detail}</span></div>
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
    <header className="header"><div className="wrap nav">
      <a href="#sistema" aria-label="Barbermark, início"><Logo width={150} /></a>
      <nav aria-label="Menu principal">{sections.map(([name, id]) => <a key={id} href={"#" + id}>{name}</a>)}</nav>
      {cta("Conhecer a Barbermark")}
    </div></header>
    <main>
      <section id="sistema" className="hero"><div className="wrap columns">
        <div className="hero-copy">
          <Logo width={244} />
          <h1>Da agenda ao caixa. <em>Do primeiro corte ao próximo.</em></h1>
          <p>A Barbermark está desenvolvendo um app para reunir agenda, caixa e gestão com um CRM que acompanha o ritmo de cada cliente.</p>
          {cta("Quero conhecer o sistema")}
          <div className="proof"><span className="bubbles" aria-hidden="true"><i>✓</i><i>↗</i><i>◷</i></span><span><b>Agenda, caixa e CRM</b> no mesmo app</span></div>
        </div>
        <Agenda />
      </div></section>
      <section id="crm" className="feature crm-section"><div className="wrap">
        <div className="section-intro">
          <span className="eyebrow">CRM Barbermark</span>
          <h2>O horário foi marcado. <em>O relacionamento continua.</em></h2>
          <p>O CRM da Barbermark foi pensado para enviar a mensagem certa em cada etapa, da confirmação do corte ao convite para voltar.</p>
          <small className="release-note">Automações previstas para o app · Mensagens ilustrativas</small>
        </div>
        <div className="crm-grid">
          {automations.map(({ trigger, title, detail, message }, index) => (
            <article className="crm-card" key={title}>
              <div className="crm-card-top"><span className="crm-number">0{index + 1}</span><span>{trigger}</span></div>
              <h3>{title}</h3>
              <p>{detail}</p>
              <blockquote>{message}</blockquote>
            </article>
          ))}
        </div>
        <div className="section-action">{cta("Quero conhecer o CRM")}</div>
      </div></section>
      <section id="recursos" className="feature capabilities-section"><div className="wrap">
        <div className="section-intro">
          <span className="eyebrow">Gestão da barbearia</span>
          <h2>O que entra na operação, <em>do corte ao fechamento.</em></h2>
          <p>Recursos previstos para conectar o agendamento, o atendimento e a gestão em um só app.</p>
        </div>
        <div className="capability-grid">
          {capabilities.map(({ name, description }) => (
            <article className="capability-card" key={name}>
              <span aria-hidden="true">✓</span>
              <div><h3>{name}</h3><p>{description}</p></div>
            </article>
          ))}
        </div>
      </div></section>
      <section id="indicadores" className="feature tint"><div className="wrap columns">
        <Phone />
        <div className="copy">
          <span className="eyebrow">Indicadores de performance</span>
          <h2>Entenda o movimento da sua barbearia. <em>Decida com clareza.</em></h2>
          <p>Veja como seus clientes voltam, como a agenda está ocupada e onde vale ajustar a operação.</p>
          <ul><li>Identifique quem voltou e quem está há mais tempo sem marcar.</li><li>Acompanhe frequência, ocupação e ticket médio.</li><li>Encontre horários livres e oportunidades de retorno.</li></ul>
          {cta("Quero ver os indicadores")}
        </div>
      </div></section>
      <section id="tempo-real" className="feature"><div className="wrap columns">
        <div className="copy">
          <span className="eyebrow">Dados em tempo real</span>
          <h2>Decida com os <em>números da sua barbearia</em> na mão.</h2>
          <p>Visualize atendimentos, receitas e o movimento da equipe. Acompanhe o caminho de cada visita, da reserva à comanda.</p>
          {cta("Ver como funciona")}
        </div>
        <Dashboard active={active} change={setActive} />
      </div></section>
      <section id="planos" className="plans wrap">
        <div className="plan-card">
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
