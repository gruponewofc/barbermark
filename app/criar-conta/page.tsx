"use client";

// Cadastro do DONO: cria a conta e a barbearia juntas.
import Link from "next/link";
import { go } from "../entrar/nav";
import { AuthShell, ErrorLine, formValue, PasswordInput, post, useSubmit } from "../entrar/auth-ui";

export default function CriarConta() {
  const { busy, error, run } = useSubmit();
  return <AuthShell>
    <section className="au-card">
      <div><span className="eyebrow">Para donos de barbearia</span><h1>Crie a conta da sua barbearia</h1></div>
      <p>Você vira o dono do painel. Depois é só convidar a recepção e os barbeiros e mandar o link do app para os clientes.</p>
      <form className="pn-form" onSubmit={(e) => {
        e.preventDefault();
        const data = { acao: "cadastro", nome: formValue(e, "nome"), barbearia: formValue(e, "barbearia"), email: formValue(e, "email"), senha: formValue(e, "senha") };
        run(async () => { await post("/api/auth/equipe", data); go("/painel"); });
      }}>
        <label>Seu nome<input name="nome" required maxLength={80} autoComplete="name" /></label>
        <label>Nome da barbearia<input name="barbearia" required maxLength={80} placeholder="Ex.: Barbearia do Caio" /></label>
        <label>E-mail<input name="email" type="email" required autoComplete="email" inputMode="email" /></label>
        <PasswordInput autoComplete="new-password" hint="Pelo menos 8 caracteres, com letras e números." />
        <ErrorLine text={error} />
        <button className="cta" disabled={busy}>{busy ? "Criando…" : "Criar conta e abrir o painel"}</button>
      </form>
      <p className="au-foot">Já tem conta? <Link href="/entrar">Entrar</Link></p>
    </section>
  </AuthShell>;
}
