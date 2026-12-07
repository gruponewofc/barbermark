"use client";

// App do cliente de uma barbearia: entra com o WhatsApp + código, sem senha.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "../../effects";
import { go, lastSegment } from "../../entrar/nav";
import { AuthShell, ErrorLine, formValue, post, useSubmit } from "../../entrar/auth-ui";

type Shop = { name: string; slug: string; ready: boolean; themeColor?: string | null };

export default function AppCliente() {
  // Lido da URL só no navegador (não aparece na tela, então não muda a hidratação).
  const [slug] = useState(() => typeof location === "undefined" ? "" : lastSegment());
  const [shop, setShop] = useState<Shop | null>(null);
  const [bad, setBad] = useState("");
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState<"telefone" | "codigo">("telefone");
  const [novo, setNovo] = useState(false);
  const [devCode, setDevCode] = useState("");
  const { busy, error, run, setError } = useSubmit();

  useEffect(() => {
    const s = slug;
    fetch(`/api/auth/cliente?b=${encodeURIComponent(s)}`).then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (res.ok) setShop(body as Shop); else setBad((body as { error?: string }).error ?? "Barbearia não encontrada.");
    }).catch(() => setBad("Sem conexão. Tente de novo."));
  }, [slug]);

  const askCode = (tel: string) => run(async () => {
    const r = await post<{ novo: boolean; devCode?: string }>("/api/auth/cliente", { acao: "codigo", b: slug, telefone: tel });
    setPhone(tel); setNovo(r.novo); setDevCode(r.devCode ?? ""); setStep("codigo");
  });

  return <AuthShell color={shop?.themeColor}>
    <section className="au-card">
      {bad ? <><h1>Ops</h1><p>{bad}</p><p className="au-foot"><Link href="/entrar">Procurar minha barbearia</Link></p></>
        : !shop ? <p>Carregando…</p>
        : !shop.ready ? <>
          <div><span className="eyebrow">{shop.name}</span><h1>O app ainda não está ativo</h1></div>
          <p>A barbearia ainda está conectando o WhatsApp dela. Enquanto isso, marque seu horário direto pelo WhatsApp da barbearia.</p>
        </> : step === "telefone" ? <>
          <div><span className="eyebrow">{shop.name}</span><h1>Marque seu horário pelo app</h1></div>
          <p>Digite seu WhatsApp. A gente manda um código para você entrar, sem senha.</p>
          <form className="pn-form" onSubmit={(e) => { e.preventDefault(); askCode(formValue(e, "telefone")); }}>
            <label>Seu WhatsApp com DDD<input name="telefone" required inputMode="tel" autoComplete="tel" placeholder="(11) 98888-7777" /></label>
            <ErrorLine text={error} />
            <button className="cta" disabled={busy}><Icon name="chat" /> {busy ? "Enviando…" : "Receber código no WhatsApp"}</button>
          </form>
        </> : <>
          <div><span className="eyebrow">{shop.name}</span><h1>Digite o código</h1></div>
          <p>Mandamos um código de 6 dígitos para o seu WhatsApp. Ele vale por 10 minutos.</p>
          {devCode && <p className="au-ok">Modo de teste (o WhatsApp ainda não manda de verdade): o código é <b>{devCode}</b></p>}
          <form className="pn-form" onSubmit={(e) => {
            e.preventDefault();
            const codigo = formValue(e, "codigo"), nome = formValue(e, "nome"), aceita = new FormData(e.currentTarget).get("aceita") === "on";
            run(async () => { await post("/api/auth/cliente", { acao: "confirmar", b: slug, telefone: phone, codigo, nome, aceita }); go("/painel"); });
          }}>
            <label>Código<input name="codigo" className="au-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" /></label>
            {novo && <>
              <label>Primeira vez aqui? Seu nome<input name="nome" required minLength={2} maxLength={80} autoComplete="name" /></label>
              <label className="pn-check"><input type="checkbox" name="aceita" defaultChecked /> Quero receber lembretes e novidades pelo WhatsApp</label>
            </>}
            <ErrorLine text={error} />
            <button className="cta" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
            <button type="button" className="pn-link-btn" onClick={() => { setStep("telefone"); setError(""); }}>Trocar número ou pedir outro código</button>
          </form>
        </>}
    </section>
    <p className="au-foot">Trabalha nessa barbearia? <Link href="/entrar">Entrar no painel</Link></p>
  </AuthShell>;
}
