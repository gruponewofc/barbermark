"use client";

// Porta de entrada única. A pessoa só diz se é da barbearia ou cliente;
// o papel (dono, recepção, barbeiro) o sistema descobre pelo cadastro.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "../effects";
import { go } from "./nav";
import { AuthShell, ErrorLine, formValue, PasswordInput, post, useSubmit } from "./auth-ui";

type Found = { name: string; slug: string };

export default function Entrar() {
  const [tab, setTab] = useState<"equipe" | "cliente">("equipe");
  const { busy, error, run } = useSubmit();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);

  useEffect(() => {
    if (q.trim().length < 3) return;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/auth/cliente?busca=${encodeURIComponent(q.trim())}`).catch(() => null);
      const body = await res?.json().catch(() => null) as { shops?: Found[] } | null;
      setFound(body?.shops ?? []);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  return <AuthShell>
    <div className="au-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === "equipe"} className={tab === "equipe" ? "on" : ""} onClick={() => setTab("equipe")}><Icon name="scissors" /> Sou da barbearia</button>
      <button type="button" role="tab" aria-selected={tab === "cliente"} className={tab === "cliente" ? "on" : ""} onClick={() => setTab("cliente")}><Icon name="users" /> Sou cliente</button>
    </div>

    {tab === "equipe" ? <section className="au-card">
      <div><span className="eyebrow">Dono, recepção e barbeiros</span><h1>Entrar no painel</h1></div>
      <form className="pn-form" onSubmit={(e) => {
        e.preventDefault();
        const email = formValue(e, "email"), senha = formValue(e, "senha");
        run(async () => { await post("/api/auth/equipe", { acao: "entrar", email, senha }); go("/painel"); });
      }}>
        <label>E-mail<input name="email" type="email" required autoComplete="email" inputMode="email" /></label>
        <PasswordInput />
        <ErrorLine text={error} />
        <button className="cta" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
      </form>
      <details className="au-forgot"><summary>Esqueci minha senha</summary>
        <p><b>Recepção e barbeiros:</b> peça para o dono tocar em <b>Novo link de acesso</b> no seu nome (em Serviços e equipe). Pelo link você cria uma senha nova.</p>
        <p><b>Dono:</b> fale com a Barbermark pelo WhatsApp. A gente libera uma senha nova na hora.</p>
      </details>
      <ul className="au-who">
        <li><Icon name="check" /><span><b>Dono:</b> a Barbermark libera o seu acesso quando você contrata. Entre com o e-mail e a senha que você recebeu.</span></li>
        <li><Icon name="check" /><span><b>Recepção e barbeiros:</b> o dono manda um link de convite. Você cria a senha por ele e depois entra aqui.</span></li>
      </ul>
      <p className="au-foot">Ainda não usa a Barbermark? <Link href="/criar-conta">Como contratar</Link></p>
    </section> : <section className="au-card">
      <div><span className="eyebrow">Clientes</span><h1>Entre pelo app da sua barbearia</h1></div>
      <p>Você entra com o seu número do WhatsApp, sem senha: a barbearia manda um código no seu WhatsApp. Use o link ou o QR code que a barbearia te passou, ou procure pelo nome:</p>
      <label className="pn-form">Nome da barbearia<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: Barbearia do Caio" /></label>
      {q.trim().length >= 3 && <div className="au-search">
        {found.map((s) => <Link key={s.slug} href={`/b/${s.slug}`}>{s.name}<Icon name="right" /></Link>)}
        {!found.length && <p className="pn-muted small">Nenhuma barbearia com esse nome.</p>}
      </div>}
    </section>}
  </AuthShell>;
}
