"use client";

// Painel Barbermark: o fundador cria o acesso de cada barbearia, manda o login
// para o dono, troca a senha esquecida e bloqueia quem não pagou.
import { useCallback, useEffect, useState } from "react";
import { Effects, Icon } from "../effects";
import { ErrorLine, formValue, PasswordInput, post, useSubmit } from "../entrar/auth-ui";
import { appUrl, go } from "../entrar/nav";
import "../motion.css";
import "../painel/painel.css";
import "../entrar/auth.css";
import "./admin.css";
import { BrandLogo } from "../painel/tema";
import { applyTheme } from "../../lib/theme";

type ShopRow = {
  id: string; name: string; slug: string | null; createdAt: string; blockedAt: string | null;
  owner: { name: string; email: string } | null;
  pending: { email: string | null; name: string | null; expiresAt: string | null } | null;
  clients: number; team: number;
};
type Data = { me: { name: string; email: string }; shops: ShopRow[]; appOrigin?: string };
type Sent = { title: string; text: string; phone: string };

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const phoneDigits = (v: string) => { const d = v.replace(/\D/g, ""); return d.length >= 10 && d.length <= 11 ? "55" + d : d.length >= 12 ? d : ""; };
function newPassword() {
  const letters = "abcdefghjkmnpqrstuvwxyz", digits = "23456789";
  const pick = (set: string, n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => set[b % set.length]).join("");
  return "Barba" + pick(letters, 3) + pick(digits, 4);
}
const statusOf = (s: ShopRow) => s.blockedAt ? { label: "Bloqueada", cls: "bad" } : s.owner ? { label: "Ativa", cls: "ok" } : { label: "Aguardando o dono", cls: "wait" };

export default function Admin() {
  const [data, setData] = useState<Data | null>(null);
  const [gate, setGate] = useState<"" | "login" | "proibido" | "erro">("");
  const [msg, setMsg] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"barbearias" | "nova">("barbearias");

  const apply = useCallback(async (res: Response | null) => {
    const body = await res?.json().catch(() => ({})) as Data & { error?: string };
    if (!res) { setGate("erro"); setMsg("Sem conexão. Tente de novo."); return; }
    if (res.status === 401) return setGate("login");
    if (res.status === 403) { setGate("proibido"); setMsg(body.error ?? ""); return; }
    if (!res.ok) { setGate("erro"); setMsg(body.error ?? "Algo deu errado."); return; }
    setGate(""); setData(body);
  }, []);
  const load = () => fetch("/api/admin").catch(() => null).then(apply);
  useEffect(() => { fetch("/api/admin").catch(() => null).then(apply); }, [apply]);

  const logout = async () => { await fetch("/api/auth/equipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "sair" }) }).catch(() => null); go("/entrar"); };

  if (gate === "login") return <AdminLogin onDone={load} />;
  if (gate) return <Frame><section className="pn-card pn-narrow glow">
    <span className="eyebrow">Painel Barbermark</span><h1>{gate === "proibido" ? "Essa área é só da equipe Barbermark." : "Não deu para abrir."}</h1>
    {msg && <p className="pn-sub">{msg}</p>}
    <button type="button" className="pn-logout" onClick={logout}><Icon name="lock" /> Sair</button>
  </section></Frame>;
  if (!data) return <Frame><div className="pn-loading"><span className="live-dot" /> Carregando…</div></Frame>;

  const shops = data.shops.filter((s) => !q || `${s.name} ${s.owner?.email ?? ""} ${s.owner?.name ?? ""} ${s.pending?.email ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const active = data.shops.filter((s) => s.owner && !s.blockedAt).length;
  const waiting = data.shops.filter((s) => !s.owner && !s.blockedAt).length;
  const blocked = data.shops.filter((s) => s.blockedAt).length;
  const update = (shops: ShopRow[]) => setData({ ...data, shops });

  return <Frame>
    <header className="adm-top">
      <BrandLogo width={140} />
      <span className="adm-who">{data.me.name || data.me.email}<button type="button" className="pn-logout" onClick={logout}><Icon name="lock" /> Sair</button></span>
    </header>
    <div className="adm-head">
      <div><span className="eyebrow">Painel Barbermark</span><h1>Barbearias e acessos</h1>
        <p className="pn-sub">Só você cria o acesso de uma barbearia. Na hora em que você cria, ela já fica liberada e ligada aqui.</p></div>
      <button type="button" className="cta" onClick={() => { setTab("nova"); setSent(null); }}><Icon name="plus" /> Nova barbearia</button>
    </div>
    <div className="adm-kpis">
      <div><small>Ativas</small><b>{active}</b></div>
      <div><small>Aguardando o dono</small><b>{waiting}</b></div>
      <div><small>Bloqueadas</small><b>{blocked}</b></div>
      <div><small>Clientes nas barbearias</small><b>{data.shops.reduce((n, s) => n + s.clients, 0)}</b></div>
    </div>

    {sent && <SentCard sent={sent} onClose={() => setSent(null)} />}

    {tab === "nova" ? <NewShop onCancel={() => setTab("barbearias")} onCreated={(shops, s) => { update(shops); setSent(s); setTab("barbearias"); }} />
      : <section className="pn-card glow">
        <div className="adm-list-head"><strong>{data.shops.length} barbearia{data.shops.length === 1 ? "" : "s"}</strong>
          <label className="adm-search"><Icon name="eye" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou e-mail" aria-label="Buscar barbearia" /></label></div>
        {!data.shops.length && <p className="pn-muted">Nenhuma barbearia ainda. Toque em <b>Nova barbearia</b> para liberar o primeiro cliente.</p>}
        <ul className="adm-list">{shops.map((s) => <ShopItem key={s.id} s={s} app={data.appOrigin} onChange={update} onSent={setSent} />)}</ul>
      </section>}
  </Frame>;
}

function Frame({ children }: { children: React.ReactNode }) {
  // O Painel Barbermark é sempre verde, mesmo vindo do painel de uma barbearia com outra cor.
  useEffect(() => { applyTheme(null); }, []);
  return <div className="pn adm"><Effects /><main className="adm-box">{children}</main></div>;
}

function AdminLogin({ onDone }: { onDone: () => void }) {
  const { busy, error, run } = useSubmit();
  const [first, setFirst] = useState(false);
  return <Frame><section className="au-card adm-login">
    <div><span className="eyebrow">Painel Barbermark</span><h1>{first ? "Primeiro acesso do administrador" : "Entrar como administrador"}</h1></div>
    {first ? <>
      <p>Use o e-mail de administrador e o código de instalação que você recebeu de quem instalou o sistema. Isso só funciona uma vez: depois, entre com e-mail e senha.</p>
      <form className="pn-form" onSubmit={(e) => {
        e.preventDefault();
        const body = { acao: "primeiro_acesso", nome: formValue(e, "nome"), email: formValue(e, "email"), senha: formValue(e, "senha"), codigo: formValue(e, "codigo") };
        run(async () => { await post("/api/admin", body); onDone(); });
      }}>
        <label>Seu nome<input name="nome" required maxLength={80} autoComplete="name" /></label>
        <label>E-mail de administrador<input name="email" type="email" required autoComplete="email" /></label>
        <label>Código de instalação<input name="codigo" required autoComplete="off" spellCheck={false} /></label>
        <PasswordInput autoComplete="new-password" label="Crie uma senha forte" hint="Pelo menos 12 caracteres, com letras e números. É a chave de todas as barbearias." />
        <ErrorLine text={error} />
        <button className="cta" disabled={busy}>{busy ? "Criando…" : "Criar acesso e entrar"}</button>
      </form>
    </> : <form className="pn-form" onSubmit={(e) => {
      e.preventDefault();
      const body = { acao: "entrar", email: formValue(e, "email"), senha: formValue(e, "senha") };
      run(async () => { await post("/api/auth/equipe", body); onDone(); });
    }}>
      <label>E-mail<input name="email" type="email" required autoComplete="email" /></label>
      <PasswordInput />
      <ErrorLine text={error} />
      <button className="cta" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
    </form>}
    <button type="button" className="pn-link-btn" onClick={() => setFirst(!first)}>{first ? "Já tenho senha" : "Primeiro acesso? Criar a senha do administrador"}</button>
  </section></Frame>;
}

function NewShop({ onCancel, onCreated }: { onCancel: () => void; onCreated: (shops: ShopRow[], sent: Sent) => void }) {
  const { busy, error, run } = useSubmit();
  const [mode, setMode] = useState<"senha" | "link">("senha");
  const [pass, setPass] = useState(newPassword);
  return <section className="pn-card glow adm-new">
    <div className="pn-card-head"><div><small>Liberar um cliente novo</small><strong>Nova barbearia</strong></div>
      <button type="button" className="pn-icon-btn" aria-label="Fechar" onClick={onCancel}><Icon name="x" size={18} /></button></div>
    <form className="pn-form" onSubmit={(e) => {
      e.preventDefault();
      const barbearia = formValue(e, "barbearia"), dono = formValue(e, "dono"), email = formValue(e, "email").toLowerCase(), phone = formValue(e, "whatsapp");
      run(async () => {
        const r = await post<{ link: string | null; login: { url: string; email: string } | null; shops: ShopRow[] }>("/api/admin",
          { acao: "nova_barbearia", barbearia, dono, email, senha: mode === "senha" ? pass : "" });
        const first = dono.split(" ")[0];
        const text = r.login
          ? `Oi, ${first}! A ${barbearia} já está liberada na Barbermark 💈\n\nEntre em: ${r.login.url}\nE-mail: ${r.login.email}\nSenha: ${pass}\n\nNo primeiro acesso, cadastre seus barbeiros em "Serviços e equipe".`
          : `Oi, ${first}! A ${barbearia} já está liberada na Barbermark 💈\n\nAbra este link e crie a sua senha (vale por 7 dias):\n${r.link}\n\nDepois é só entrar com o seu e-mail (${email}) e essa senha.`;
        onCreated(r.shops, { title: `${barbearia} liberada`, text, phone: phoneDigits(phone) });
      });
    }}>
      <div className="pn-pair">
        <label>Nome da barbearia<input name="barbearia" required maxLength={80} placeholder="Ex.: Barbearia do Caio" /></label>
        <label>Nome do dono<input name="dono" required maxLength={80} /></label>
      </div>
      <div className="pn-pair">
        <label>E-mail do dono (é o login dele)<input name="email" type="email" required maxLength={200} /></label>
        <label>WhatsApp do dono (para mandar o acesso)<input name="whatsapp" inputMode="tel" placeholder="(11) 98888-7777" /></label>
      </div>
      <fieldset className="adm-mode"><legend>Como o dono entra</legend>
        <button type="button" className={mode === "senha" ? "on" : ""} onClick={() => setMode("senha")}><b>Eu defino a senha agora</b><small>Ele entra na hora com e-mail e senha.</small></button>
        <button type="button" className={mode === "link" ? "on" : ""} onClick={() => setMode("link")}><b>Mandar link para ele criar</b><small>Ele abre o link e escolhe a senha (vale 7 dias).</small></button>
      </fieldset>
      {mode === "senha" && <label>Senha inicial do dono
        <span className="au-pass"><input value={pass} onChange={(e) => setPass(e.target.value)} minLength={8} maxLength={60} required autoComplete="off" />
          <button type="button" className="mini" onClick={() => setPass(newPassword())}>Gerar outra</button></span>
        <small className="au-hint">Pelo menos 8 caracteres, com letras e números. Ele pode pedir uma nova quando quiser.</small></label>}
      <ErrorLine text={error} />
      <button className="cta" disabled={busy}><Icon name="check" /> {busy ? "Criando…" : "Criar barbearia e liberar o acesso"}</button>
    </form>
  </section>;
}

function SentCard({ sent, onClose }: { sent: Sent; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return <section className="pn-card glow adm-sent" role="status">
    <div className="pn-card-head"><div><small>Pronto! Agora mande para o dono</small><strong>{sent.title}</strong></div>
      <button type="button" className="pn-icon-btn" aria-label="Fechar" onClick={onClose}><Icon name="x" size={18} /></button></div>
    <pre>{sent.text}</pre>
    <div className="pn-actions">
      <a className="cta" href={`https://wa.me/${sent.phone}?text=${encodeURIComponent(sent.text)}`} target="_blank" rel="noreferrer"><Icon name="chat" /> Mandar no WhatsApp{sent.phone ? "" : " (escolher contato)"}</a>
      <button type="button" className="mini" onClick={() => navigator.clipboard?.writeText(sent.text).then(() => setCopied(true)).catch(() => setCopied(false))}><Icon name="copy" /> {copied ? "Copiado" : "Copiar mensagem"}</button>
    </div>
  </section>;
}

function ShopItem({ s, app, onChange, onSent }: { s: ShopRow; app?: string; onChange: (shops: ShopRow[]) => void; onSent: (s: Sent) => void }) {
  const { busy, error, run } = useSubmit();
  const [mode, setMode] = useState<"" | "senha" | "bloquear">("");
  const [pass, setPass] = useState("");
  const st = statusOf(s);
  const who = s.owner ?? (s.pending?.email ? { name: s.pending.name ?? "", email: s.pending.email } : null);
  const first = (who?.name || "").split(" ")[0] || "tudo bem";
  return <li className="adm-shop">
    <div className="adm-shop-main">
      <span className="avatar">{s.name.slice(0, 2).toUpperCase()}</span>
      <div>
        <b>{s.name} <em className={"adm-tag " + st.cls}>{st.label}</em></b>
        <small>{who ? `${who.name ? who.name + " · " : ""}${who.email}` : "sem dono"} · desde {fmtDate(s.createdAt)}</small>
        <small>{s.clients} clientes · {s.team} barbeiros{s.slug ? ` · app: ${(app ? `${app}/b/${s.slug}` : appUrl(`/b/${s.slug}`)).replace(/^https?:\/\//, "")}` : ""}</small>
      </div>
    </div>
    <div className="adm-shop-actions">
      <button type="button" className="mini primary" disabled={busy} onClick={() => run(async () => { await post("/api/admin", { acao: "suporte", shopId: s.id }); go("/painel"); })}><Icon name="eye" /> Entrar no painel</button>
      {s.owner && <button type="button" className="mini" disabled={busy} onClick={() => { setMode(mode === "senha" ? "" : "senha"); setPass(newPassword()); }}><Icon name="lock" /> Nova senha do dono</button>}
      <button type="button" className="mini" disabled={busy} onClick={() => run(async () => {
        const r = await post<{ link: string; shops: ShopRow[] }>("/api/admin", { acao: "link_dono", shopId: s.id });
        onChange(r.shops);
        onSent({ title: `Link de acesso · ${s.name}`, phone: "", text: `Oi, ${first}! Aqui está o seu link de acesso da ${s.name} na Barbermark. Abra e crie a sua senha (vale por 7 dias):\n${r.link}` });
      })}><Icon name="copy" /> {s.owner ? "Link para o dono" : "Reenviar link do dono"}</button>
      {s.blockedAt
        ? <button type="button" className="mini" disabled={busy} onClick={() => run(async () => { onChange((await post<{ shops: ShopRow[] }>("/api/admin", { acao: "bloquear", shopId: s.id, bloquear: false })).shops); })}><Icon name="check" /> Liberar</button>
        : <button type="button" className="mini danger" disabled={busy} onClick={() => setMode(mode === "bloquear" ? "" : "bloquear")}><Icon name="x" /> Bloquear</button>}
    </div>
    {mode === "senha" && <form className="pn-form adm-inline" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        const r = await post<{ login: { url: string; email: string }; shops: ShopRow[] }>("/api/admin", { acao: "senha_dono", shopId: s.id, senha: pass });
        onChange(r.shops); setMode("");
        onSent({ title: `Senha nova · ${s.name}`, phone: "", text: `Oi, ${first}! Sua senha da Barbermark foi trocada.\n\nEntre em: ${r.login.url}\nE-mail: ${r.login.email}\nSenha nova: ${pass}` });
      });
    }}>
      <label>Senha nova do dono<span className="au-pass"><input value={pass} onChange={(e) => setPass(e.target.value)} minLength={8} maxLength={60} required autoComplete="off" />
        <button type="button" className="mini" onClick={() => setPass(newPassword())}>Gerar outra</button></span>
        <small className="au-hint">A senha antiga para de funcionar e o dono sai dos outros aparelhos.</small></label>
      <button className="cta" disabled={busy}>Trocar a senha</button>
    </form>}
    {mode === "bloquear" && <div className="adm-inline adm-confirm">
      <span>Bloquear <b>{s.name}</b>? Dono, equipe e clientes não entram mais e as mensagens automáticas param. Os dados ficam guardados e você libera quando quiser.</span>
      <span className="pn-actions">
        <button type="button" className="mini danger" disabled={busy} onClick={() => run(async () => { onChange((await post<{ shops: ShopRow[] }>("/api/admin", { acao: "bloquear", shopId: s.id, bloquear: true })).shops); setMode(""); })}>Sim, bloquear</button>
        <button type="button" className="mini" onClick={() => setMode("")}>Cancelar</button>
      </span>
    </div>}
    <ErrorLine text={error} />
  </li>;
}


