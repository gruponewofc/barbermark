// Dados de exemplo para conhecer o painel: 3 barbeiros, 16 clientes, histórico
// de 3 meses, agenda de hoje e amanhã cheia e conversas já acontecendo.
// Função pura: quem chama grava as linhas no banco (servidor ou link de teste).
import { addMonth } from "./access";
import { DEFAULT_TEMPLATES, render, type AppointmentStatus, type MessageKind, type RuleTrigger } from "./engine";

export type DemoData = {
  services: { id: string; name: string; durationMin: number; priceCents: number }[];
  professionals: { id: string; name: string; commissionPct: number }[];
  clients: { id: string; name: string; phone: string; birthday: string | null; consent: boolean }[];
  appointments: {
    id: string; clientId: string; serviceId: string; professionalId: string; startsAt: string; status: AppointmentStatus;
    paymentMethod?: string | null; subscriptionId?: string | null; priceCents?: number | null;
  }[];
  messages: {
    id: string; clientId: string; kind: MessageKind; dedupeKey: string; appointmentId: string | null; campaignId: string | null;
    body: string; sentAt: string; reply: string | null; replyText: string | null; repliedAt: string | null;
  }[];
  campaigns: { id: string; name: string; message: string; segment: string; sentAt: string; recipients: number; createdAt: string }[];
  plans: { id: string; name: string; description: string; priceCents: number; serviceIds: string; quantity: number | null; discountPct: number; createdAt: string }[];
  subscriptions: { id: string; clientId: string; planId: string; startedAt: string; renewsAt: string; lastPaidAt: string | null; status: string }[];
  products: { id: string; name: string; priceCents: number; costCents: number; stock: number; minStock: number; createdAt: string }[];
  stockMoves: { id: string; productId: string; kind: string; qty: number; unitCents: number; costCents: number; clientId: string | null; appointmentId: string | null; professionalId: string | null; paymentMethod: string | null; at: string }[];
  blocks: { id: string; professionalId: string; startsAt: string; endsAt: string; reason: string; kind: string; createdAt: string }[];
  waitlist: { id: string; clientId: string; serviceId: string; professionalId: string | null; day: string; fromTime: string; toTime: string; status: string; createdAt: string }[];
  rules: { id: string; name: string; trigger: RuleTrigger; offset: number; serviceId: string | null; professionalId: string | null; message: string; enabled: boolean; createdAt: string }[];
};

const MIN = 60_000;
const DAY = 86_400_000;
// São Paulo não tem horário de verão desde 2019.
const OFFSET = "-03:00";

export function buildDemo(now: Date, uuid: () => string, shopName: string): DemoData {
  const dayKey = (offset: number) => new Date(now.getTime() - 3 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
  const at = (offset: number, hhmm: string) => new Date(`${dayKey(offset)}T${hhmm}:00${OFFSET}`).toISOString();
  const todayMD = dayKey(0).slice(5);

  const svc = {
    corte: { id: uuid(), name: "Corte", durationMin: 30, priceCents: 4500 },
    barba: { id: uuid(), name: "Barba", durationMin: 30, priceCents: 3500 },
    combo: { id: uuid(), name: "Corte + barba", durationMin: 50, priceCents: 7500 },
    sobrancelha: { id: uuid(), name: "Sobrancelha", durationMin: 15, priceCents: 1500 },
    risquinho: { id: uuid(), name: "Risquinho / desenho", durationMin: 10, priceCents: 1000 },
    pigmentacao: { id: uuid(), name: "Pigmentação", durationMin: 40, priceCents: 6000 },
    nevou: { id: uuid(), name: "Nevou (platinado)", durationMin: 120, priceCents: 18000 },
    selagem: { id: uuid(), name: "Selagem", durationMin: 60, priceCents: 9000 },
  };
  type SvcKey = keyof typeof svc;
  const pro = { caio: { id: uuid(), name: "Caio", commissionPct: 50 }, lucas: { id: uuid(), name: "Lucas", commissionPct: 40 }, rafael: { id: uuid(), name: "Rafael", commissionPct: 40 } };
  type ProKey = keyof typeof pro;

  // [nome, telefone, aniversário, autorizou, ritmo de retorno em dias]
  const people: [string, string, string | null, boolean, number][] = [
    ["João Pereira", "11988887777", "1992-07-10", true, 21],
    ["Pedro Almeida", "11977776666", "1988-01-22", true, 14],
    ["Marcos Souza", "11966665555", `1995-${todayMD}`, true, 20],
    ["Rafael Costa", "11955554444", null, true, 21],
    ["Bruno Lima", "11944443333", `1990-${todayMD}`, false, 30],
    ["Thiago Martins", "11991234567", "1997-03-14", true, 15],
    ["Gustavo Rocha", "11992345678", "1993-11-02", true, 18],
    ["Felipe Andrade", "21993456789", "1999-05-27", true, 25],
    ["Leonardo Dias", "11994567890", "1986-09-09", true, 28],
    ["Matheus Carvalho", "11995678901", null, true, 14],
    ["Diego Nascimento", "31996789012", "1991-12-19", true, 21],
    ["André Barbosa", "11997890123", "1984-04-03", true, 30],
    ["Vinícius Ramos", "11998901234", "2000-08-15", true, 16],
    ["Henrique Moura", "11999012345", "1994-02-28", true, 20],
    ["Caio Fernandes", "11981234098", "1998-06-30", true, 18],
    ["Lucas Teixeira", "11982345109", "1996-10-21", true, 24],
  ];
  const clients = people.map(([name, phone, birthday, consent]) => ({ id: uuid(), name, phone, birthday, consent }));
  const C = (name: string) => clients.find((c) => c.name.startsWith(name))!;

  const appointments: DemoData["appointments"] = [];
  const messages: DemoData["messages"] = [];
  const add = (clientId: string, s: SvcKey, p: ProKey, startsAt: string, status: AppointmentStatus) => {
    const a = { id: uuid(), clientId, serviceId: svc[s].id, professionalId: pro[p].id, startsAt, status };
    appointments.push(a);
    return a;
  };

  // Histórico: 3 visitas por cliente, no ritmo de cada um.
  const histServices: SvcKey[] = ["corte", "combo", "barba", "corte", "pigmentacao", "combo", "selagem"];
  const pros: ProKey[] = ["caio", "lucas", "rafael"];
  people.forEach(([name, , , , rhythm], i) => {
    const client = clients[i];
    // Pedro está no 16º dia (volta a cada 14 + 2 de carência): recebe o convite de retorno.
    // Rafael sumiu há 2 meses: entra no segmento de inativos.
    const lastAgo = name.startsWith("Pedro") ? 16 : name.startsWith("Rafael") ? 60 : 2 + (i * 5) % Math.max(3, rhythm - 4);
    for (let v = 0; v < 3; v++) {
      const daysAgo = lastAgo + v * rhythm;
      if (daysAgo > 95) break;
      const hour = 9 + ((i * 3 + v * 2) % 9);
      // A última visita do Pedro foi há 16 dias e 1 hora, para o convite já estar vencido.
      const startsAt = name.startsWith("Pedro")
        ? new Date(now.getTime() - daysAgo * DAY - 60 * MIN).toISOString()
        : at(-daysAgo, `${String(hour).padStart(2, "0")}:00`);
      add(client.id, histServices[(i + v) % histServices.length], pros[(i + v) % 3], startsAt, "concluido");
    }
  });

  // Base de clientes da barbearia: atendidos nos últimos 13 dias (o movimento do dia a dia)
  // e uns 40 dias antes. Assim o ritmo deles é de ~40 dias e ninguém recebe convite agora.
  const firsts = ["Arthur", "Bernardo", "Davi", "Enzo", "Gabriel", "Heitor", "Igor", "Kauã", "Luan", "Murilo", "Nicolas", "Otávio", "Paulo", "Renan", "Samuel", "Tiago", "Vitor", "Wesley", "Yuri", "Breno"];
  const lasts = ["Silva", "Santos", "Oliveira", "Souza", "Lima", "Gomes", "Ribeiro"];
  const walkServices: SvcKey[] = ["corte", "corte", "combo", "barba", "corte", "combo", "sobrancelha", "pigmentacao", "selagem"];
  let w = 0;
  for (let ago = 1; ago <= 13; ago++) {
    const perDay = 7 + ((ago * 5) % 6);
    for (let k = 0; k < perDay; k++, w++) {
      const name = `${firsts[w % firsts.length]} ${lasts[Math.floor(w / firsts.length) % lasts.length]}`;
      const client = { id: uuid(), name, phone: `119${String(70000000 + w * 7919).slice(0, 8)}`, birthday: null, consent: w % 6 !== 5 };
      clients.push(client);
      const hour = 9 + (k * 7) % 10;
      const mm = k % 2 ? "30" : "00";
      add(client.id, walkServices[w % walkServices.length], pros[k % 3], at(-ago, `${String(hour).padStart(2, "0")}:${mm}`), w % 17 === 3 ? "faltou" : "concluido");
      add(client.id, walkServices[(w + 3) % walkServices.length], pros[(k + 1) % 3], at(-(ago + 38 + (w % 9)), "15:00"), "concluido");
    }
  }

  // Agenda de hoje e de amanhã. [hora, cliente, serviço]
  const plan: Record<ProKey, [string, string, SvcKey][]> = {
    caio: [["09:00", "Thiago", "corte"], ["10:00", "Gustavo", "combo"], ["11:00", "Felipe", "corte"], ["13:30", "Leonardo", "barba"], ["14:30", "Matheus", "combo"], ["16:00", "Diego", "corte"], ["17:00", "André", "sobrancelha"], ["18:00", "Vinícius", "corte"]],
    lucas: [["09:30", "Henrique", "combo"], ["11:00", "Caio Fernandes", "pigmentacao"], ["14:00", "Lucas Teixeira", "corte"], ["15:00", "Vinícius", "nevou"], ["18:00", "Marcos", "barba"]],
    rafael: [["10:00", "Leonardo", "selagem"], ["11:30", "Matheus", "corte"], ["13:00", "Felipe", "combo"], ["15:30", "Thiago", "barba"], ["17:00", "Gustavo", "combo"], ["18:30", "Henrique", "corte"]],
  };
  // João tem horário daqui a uns 20 minutos com o Caio: o lembrete sai na hora.
  const joaoStart = new Date(Math.ceil((now.getTime() + 20 * MIN) / (5 * MIN)) * 5 * MIN);
  const joaoEnd = joaoStart.getTime() + svc.corte.durationMin * MIN;
  const confirmations = ["Confirmado! Até já", "Sim, tô indo", "Confirmo 👍", "Pode deixar, chego no horário", "Sim!"];
  let n = 0;
  for (const offset of [0, 1]) {
    for (const p of pros) {
      for (const [hhmm, who, s] of plan[p]) {
        // Amanhã a agenda é um pouco mais leve.
        if (offset === 1 && (n++ % 3 === 0)) continue;
        const startsAt = at(offset, hhmm);
        const start = Date.parse(startsAt);
        const end = start + svc[s].durationMin * MIN;
        if (p === "caio" && start < joaoEnd && joaoStart.getTime() < end) continue;
        const status: AppointmentStatus = end <= now.getTime()
          ? (appointments.length % 9 === 4 ? "faltou" : "concluido")
          : start <= now.getTime() ? "confirmado"
          : appointments.length % 2 ? "confirmado" : "agendado";
        const client = C(who);
        const a = add(client.id, s, p, startsAt, status);
        // Os que já foram atendidos hoje receberam o lembrete e confirmaram pelo WhatsApp.
        if (offset === 0 && start <= now.getTime() && status !== "faltou") {
          const sent = new Date(start - 30 * MIN);
          messages.push({
            id: `lembrete:${a.id}`, clientId: client.id, kind: "lembrete", dedupeKey: `lembrete:${a.id}`, appointmentId: a.id, campaignId: null,
            body: render(DEFAULT_TEMPLATES.reminder, { nome: client.name.split(" ")[0], barbearia: shopName, horario: hhmm, servico: svc[s].name, profissional: pro[p].name }),
            sentAt: sent.toISOString(), reply: "confirmar", replyText: confirmations[messages.length % confirmations.length], repliedAt: new Date(sent.getTime() + 4 * MIN).toISOString(),
          });
        }
      }
    }
  }
  add(C("João").id, "corte", "caio", joaoStart.toISOString(), "agendado");

  // Conversa de retorno que virou agendamento (Gustavo, há 3 dias).
  const wesAgo = (d: number, hhmm: string) => at(-d, hhmm);
  const gustavo = C("Gustavo");
  const sat = add(gustavo.id, "combo", "lucas", at(2, "10:00"), "confirmado");
  messages.push(
    { id: `retorno:${gustavo.id}:demo`, clientId: gustavo.id, kind: "retorno", dedupeKey: `retorno:${gustavo.id}:demo`, appointmentId: null, campaignId: null,
      body: render(DEFAULT_TEMPLATES.return, { nome: "Gustavo", barbearia: shopName }), sentAt: wesAgo(3, "10:00"),
      reply: "texto", replyText: "Bora! Tem sábado de manhã?", repliedAt: wesAgo(3, "10:07") },
    { id: `manual:${uuid()}`, clientId: gustavo.id, kind: "manual", dedupeKey: `manual:demo-1`, appointmentId: sat.id, campaignId: null,
      body: "Tem sim! 10h com o Lucas, corte + barba. Posso confirmar?", sentAt: wesAgo(3, "10:09"),
      reply: "confirmar", replyText: "Fechado, pode confirmar", repliedAt: wesAgo(3, "10:12") },
  );

  // Campanha da semana passada.
  const campaignId = uuid();
  const campaignText = "Oi, {nome}! Sexta tem corte + barba por R$ 65 na {barbearia}. Quer garantir seu horário?";
  const targets = ["Felipe", "Leonardo", "Diego", "André", "Henrique"];
  targets.forEach((who, i) => {
    const c = C(who);
    messages.push({
      id: `campanha:${campaignId}:${c.id}`, clientId: c.id, kind: "campanha", dedupeKey: `campanha:${campaignId}:${c.id}`, appointmentId: null, campaignId,
      body: render(campaignText, { nome: c.name.split(" ")[0], barbearia: shopName }), sentAt: wesAgo(6, "11:00"),
      reply: i === 2 ? "texto" : null, replyText: i === 2 ? "Quero! Sexta 18h tem?" : null, repliedAt: i === 2 ? wesAgo(6, "11:24") : null,
    });
  });
  const campaigns = [{ id: campaignId, name: "Combo de sexta", message: campaignText, segment: "todos", sentAt: wesAgo(6, "11:00"), recipients: targets.length, createdAt: wesAgo(6, "11:00") }];

  // Forma de pagamento dos atendimentos concluídos.
  const methods = ["pix", "pix", "credito", "dinheiro", "debito", "pix", "credito"];
  appointments.forEach((a, i) => { if (a.status === "concluido") a.paymentMethod = methods[i % methods.length]; });

  // Planos (clube de assinatura) e assinantes.
  const created = at(-120, "10:00");
  const planCorte = { id: uuid(), name: "Plano Corte", description: "4 cortes por mês e 10% nos outros serviços", priceCents: 11990, serviceIds: JSON.stringify([svc.corte.id]), quantity: 4, discountPct: 10, createdAt: created };
  const planClube = { id: uuid(), name: "Clube Ilimitado", description: "Corte e barba à vontade, 15% no resto", priceCents: 19900, serviceIds: JSON.stringify([svc.corte.id, svc.barba.id, svc.combo.id]), quantity: null, discountPct: 15, createdAt: created };
  const renew = (days: number) => new Date(now.getTime() + days * DAY).toISOString();
  const subs = [
    { who: "Thiago", plan: planCorte, renewsIn: 10 },
    { who: "Gustavo", plan: planClube, renewsIn: 20 },
    { who: "Leonardo", plan: planCorte, renewsIn: 2 },
    { who: "Diego", plan: planClube, renewsIn: -3 },
    { who: "Henrique", plan: planCorte, renewsIn: 16 },
  ].map(({ who, plan, renewsIn }) => {
    const renewsAt = renew(renewsIn);
    return { id: uuid(), clientId: C(who).id, planId: plan.id, startedAt: addMonth(renewsAt, -3), renewsAt, lastPaidAt: renewsIn > 0 ? addMonth(renewsAt, -1) : addMonth(renewsAt, -1), status: "ativo" };
  });
  // Atendimentos de assinantes dentro do ciclo entram no plano.
  for (const sub of subs) {
    const plan = sub.planId === planCorte.id ? planCorte : planClube;
    const included: string[] = JSON.parse(plan.serviceIds);
    const cycleStart = Date.parse(addMonth(sub.renewsAt, -1));
    let used = 0;
    for (const a of appointments) {
      if (a.clientId !== sub.clientId || !included.includes(a.serviceId) || a.status === "cancelado" || a.status === "faltou") continue;
      const t = Date.parse(a.startsAt);
      if (t < cycleStart || t >= Date.parse(sub.renewsAt)) continue;
      if (plan.quantity !== null && used >= plan.quantity) break;
      used++;
      a.subscriptionId = sub.id; a.priceCents = 0;
      if (a.status === "concluido") a.paymentMethod = "plano";
    }
  }

  // Automações criadas pela barbearia (exemplos).
  const rules: DemoData["rules"] = [
    { id: uuid(), name: "Hora da hidratação", trigger: "apos_atendimento", offset: 15, serviceId: svc.selagem.id, professionalId: null, enabled: true, createdAt: created,
      message: "Oi, {nome}! Já faz 15 dias da sua selagem. Que tal uma hidratação para manter o resultado?" },
    { id: uuid(), name: "Remarcar quem faltou", trigger: "faltou", offset: 2, serviceId: null, professionalId: null, enabled: true, createdAt: created,
      message: "Oi, {nome}! Sentimos sua falta hoje. Quer remarcar seu {servico}? É só responder aqui." },
    { id: uuid(), name: "Plano vencendo", trigger: "plano_vencendo", offset: 3, serviceId: null, professionalId: null, enabled: true, createdAt: created,
      message: "Oi, {nome}! Seu {plano} renova em {data}. Pode deixar o pagamento em dia pelo Pix 😉" },
    { id: uuid(), name: "Avaliação do atendimento", trigger: "apos_atendimento", offset: 1, serviceId: null, professionalId: null, enabled: false, createdAt: created,
      message: "Oi, {nome}! O que achou do seu {servico} com o {profissional}? Responda com uma nota de 1 a 5." },
  ];

  // Produtos e estoque: alguns atendimentos levaram produto junto.
  const prod = (name: string, price: number, cost: number, stock: number, minStock: number) => ({ id: uuid(), name, priceCents: price, costCents: cost, stock, minStock, createdAt: created });
  const products = [
    prod("Pomada modeladora", 4500, 2200, 14, 5), prod("Óleo para barba", 3900, 1800, 3, 4), prod("Shampoo anticaspa", 3500, 1500, 9, 3),
    prod("Balm pós-barba", 4200, 2000, 2, 3), prod("Gel fixador", 2500, 1200, 20, 5),
  ];
  const stockMoves: DemoData["stockMoves"] = products.map((p) => ({ id: uuid(), productId: p.id, kind: "entrada", qty: p.stock + 6, unitCents: 0, costCents: p.costCents, clientId: null, appointmentId: null, professionalId: null, paymentMethod: null, at: at(-35, "09:00") }));
  appointments.filter((a) => a.status === "concluido" && a.paymentMethod !== "plano" && Date.parse(a.startsAt) > now.getTime() - 30 * DAY)
    .filter((_, i) => i % 6 === 2)
    .forEach((a, i) => {
      const p = products[i % products.length];
      stockMoves.push({ id: uuid(), productId: p.id, kind: "venda", qty: 1, unitCents: p.priceCents, costCents: p.costCents, clientId: a.clientId, appointmentId: a.id, professionalId: a.professionalId, paymentMethod: a.paymentMethod ?? "pix", at: a.startsAt });
    });

  // Almoço bloqueado hoje e amanhã, e férias do Rafael daqui a 10 dias.
  const blocks: DemoData["blocks"] = [];
  for (const offset of [0, 1]) for (const p of pros) {
    const [bs, be] = [Date.parse(at(offset, "12:00")), Date.parse(at(offset, "13:00"))];
    if (p === "caio" && bs < joaoEnd && joaoStart.getTime() < be) continue; // o horário do João fica livre
    blocks.push({ id: uuid(), professionalId: pro[p].id, startsAt: at(offset, "12:00"), endsAt: at(offset, "13:00"), reason: "Almoço", kind: "bloqueio", createdAt: created });
  }
  blocks.push({ id: uuid(), professionalId: pro.rafael.id, startsAt: at(10, "00:00"), endsAt: new Date(Date.parse(at(14, "00:00")) + DAY - 60_000).toISOString(), reason: "Férias", kind: "folga", createdAt: created });

  // Lista de espera para amanhã.
  const waitlist: DemoData["waitlist"] = [
    { id: uuid(), clientId: C("André").id, serviceId: svc.corte.id, professionalId: pro.caio.id, day: dayKey(1), fromTime: "09:00", toTime: "11:00", status: "ativo", createdAt: created },
    { id: uuid(), clientId: C("Felipe").id, serviceId: svc.combo.id, professionalId: null, day: dayKey(1), fromTime: "17:00", toTime: "19:00", status: "ativo", createdAt: created },
  ];

  return {
    services: Object.values(svc), professionals: Object.values(pro),
    clients, appointments, messages, campaigns,
    plans: [planCorte, planClube], subscriptions: subs, rules,
    products, stockMoves, blocks, waitlist,
  };
}
