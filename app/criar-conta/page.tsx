"use client";

// Não existe cadastro aberto: o acesso de cada barbearia é criado pela Barbermark.
// A página continua existindo para quem chegar por um link antigo.
import Link from "next/link";
import { Icon } from "../effects";
import { AuthShell } from "../entrar/auth-ui";

export default function CriarConta() {
  return <AuthShell>
    <section className="au-card">
      <div><span className="eyebrow">Para donos de barbearia</span><h1>O acesso é liberado pela Barbermark</h1></div>
      <p>Quando você contrata a Barbermark, a gente cria o acesso da sua barbearia e te manda o login pelo WhatsApp. Aí é só entrar.</p>
      <ul className="au-who">
        <li><Icon name="check" /><span><b>Já recebeu o login?</b> Entre com o e-mail e a senha que a Barbermark mandou.</span></li>
        <li><Icon name="check" /><span><b>Recebeu um link?</b> Abra o link e crie a sua senha.</span></li>
      </ul>
      <Link className="cta" href="/entrar">Ir para o login</Link>
    </section>
  </AuthShell>;
}
