"use client";

// Convite da equipe: a pessoa abre o link que o dono mandou e cria a senha.
import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell, ErrorLine, formValue, PasswordInput, post, useSubmit } from "../../entrar/auth-ui";

type Info = { shop: string; role: string; name: string; email: string; hasAccount: boolean };

export default function Convite() {
  // Lido da URL só no navegador (não aparece na tela, então não muda a hidratação).
  const [token] = useState(() => typeof location === "undefined" ? "" : location.pathname.split("/").filter(Boolean).pop() ?? "");
  const [info, setInfo] = useState<Info | null>(null);
  const [bad, setBad] = useState("");
  const { busy, error, run } = useSubmit();

  useEffect(() => {
    const t = token;
    fetch(`/api/auth/convite?t=${encodeURIComponent(t)}`).then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (res.ok) setInfo(body as Info); else setBad((body as { error?: string }).error ?? "Convite inválido.");
    }).catch(() => setBad("Sem conexão. Tente de novo."));
  }, [token]);

  return <AuthShell>
    <section className="au-card">
      {bad ? <>
        <h1>Convite inválido</h1><p>{bad}</p>
        <p className="au-foot"><Link href="/entrar">Ir para o login</Link></p>
      </> : !info ? <p>Carregando o convite…</p> : <>
        <div><span className="eyebrow">{info.role} · {info.shop}</span><h1>Oi, {info.name.split(" ")[0]}! Bem-vindo à equipe.</h1></div>
        <p>{info.hasAccount ? "Você já tem uma conta no Barbermark com esse e-mail. Digite sua senha para aceitar o convite." : "Crie sua senha para entrar no painel. Depois é só entrar com o seu e-mail e essa senha."}</p>
        <form className="pn-form" onSubmit={(e) => {
          e.preventDefault();
          const senha = formValue(e, "senha"), nome = formValue(e, "nome");
          run(async () => { await post("/api/auth/convite", { t: token, senha, nome }); location.href = "/painel"; });
        }}>
          <label>E-mail<input value={info.email} readOnly /></label>
          {!info.hasAccount && <label>Seu nome<input name="nome" defaultValue={info.name} maxLength={80} /></label>}
          <PasswordInput autoComplete={info.hasAccount ? "current-password" : "new-password"} label={info.hasAccount ? "Sua senha" : "Crie uma senha"} hint={info.hasAccount ? undefined : "Pelo menos 8 caracteres, com letras e números."} />
          <ErrorLine text={error} />
          <button className="cta" disabled={busy}>{busy ? "Entrando…" : "Aceitar convite e entrar"}</button>
        </form>
      </>}
    </section>
  </AuthShell>;
}
