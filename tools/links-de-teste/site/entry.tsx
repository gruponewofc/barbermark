// Versão de teste do site Barbermark publicada como página do Claude.
// Usa o mesmo componente da página real. Sem servidor próprio, as respostas
// do formulário são gravadas no banco desta página (capability "db"), e
// só o dono vê a lista de respostas.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Home from "/home/user/barbermark/app/page";
import { revenues } from "/home/user/barbermark/lib/lead-fields";

type Db = {
  collection(path: string): {
    doc(id?: string): { set(data: Record<string, unknown>): Promise<void> };
    orderBy(field: string, dir?: "asc" | "desc"): { limit(n: number): { onSnapshot(next: (s: { docs: { id: string; data(): Record<string, unknown> | undefined }[] }) => void, error?: (e: { code: string }) => void): () => void } };
  };
};
type ClaudeRuntime = { use(name: string): Promise<unknown> };
const runtime = (window as unknown as { claude?: ClaudeRuntime }).claude;
const dbPromise = (runtime?.use("db") ?? Promise.resolve(null)) as Promise<Db | null>;
const userPromise = (runtime?.use("user") ?? Promise.resolve(null)) as Promise<{ isOwner(): Promise<boolean>; id(): Promise<string | null> } | null>;

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function saveLead(raw: string) {
  const db = await dbPromise;
  const user = await userPromise;
  if (!db) return json({ error: "Não foi possível salvar agora. Abra o link logado na sua conta do Claude." }, 503);
  const f = JSON.parse(raw) as Record<string, string>;
  const phone = String(f.phone ?? "").replace(/\D/g, "");
  if (!/^\d{10,11}$/.test(phone)) return json({ error: "Confira o WhatsApp com DDD." }, 400);
  const lead = {
    protocolo: String(f.id ?? ""),
    nome: String(f.name ?? "").trim().slice(0, 120),
    email: String(f.email ?? "").trim().slice(0, 200),
    whatsapp: phone,
    instagram: String(f.instagram ?? "").trim().replace(/^@/, "").slice(0, 30),
    faturamento: revenues.find((r) => r.value === f.revenue)?.label ?? String(f.revenue ?? ""),
    barbeariaAberta: f.open === "sim",
    cnpjMei: f.registration === "sim",
    createdAt: new Date().toISOString(),
  };
  // O dono grava com um id novo a cada teste; outras pessoas gravam no próprio espaço.
  const owner = (await user?.isOwner().catch(() => false)) ?? false;
  const myId = owner ? null : await user?.id().catch(() => null);
  const docId = owner ? lead.protocolo || undefined : myId ?? undefined;
  if (!owner && !myId) return json({ error: "Não foi possível salvar agora. Abra o link logado na sua conta do Claude." }, 503);
  try {
    await db.collection("leads").doc(docId).set(lead);
    return json({ ok: true }, 201);
  } catch {
    return json({ error: "Sua conta não tem permissão para enviar por este link de teste." }, 403);
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/api/leads")) return saveLead(String(init?.body ?? "{}"));
  // O aviso por e-mail só existe no site oficial; aqui a resposta já ficou salva.
  if (url.includes("api.web3forms.com")) return json({ success: true }, 200);
  return realFetch(input, init);
};

type Lead = { id: string; nome: string; email: string; whatsapp: string; instagram: string; faturamento: string; barbeariaAberta: boolean; cnpjMei: boolean; createdAt: string };
const fmtPhone = (p: string) => (p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p);
const fmtDate = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Leads() {
  const [owner, setOwner] = useState(false);
  const [open, setOpen] = useState(false);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let stop = () => {};
    let alive = true;
    (async () => {
      const user = await userPromise;
      const isOwner = (await user?.isOwner().catch(() => false)) ?? false;
      const db = await dbPromise;
      if (!alive || !isOwner || !db) return;
      setOwner(true);
      const timer = setTimeout(() => setNote("Não consegui carregar as respostas ainda."), 10_000);
      stop = db.collection("leads").orderBy("createdAt", "desc").limit(500).onSnapshot((snap) => {
        clearTimeout(timer); setNote("");
        setLeads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Lead, "id">) })));
      }, () => { clearTimeout(timer); setNote("Não consegui carregar as respostas."); });
    })();
    return () => { alive = false; stop(); };
  }, []);

  if (!owner) return null;

  async function copy() {
    const rows = [["Data", "Nome", "E-mail", "WhatsApp", "Instagram", "Faturamento", "Barbearia aberta", "CNPJ/MEI"],
      ...(leads ?? []).map((l) => [fmtDate(l.createdAt), l.nome, l.email, fmtPhone(l.whatsapp), "@" + l.instagram, l.faturamento, l.barbeariaAberta ? "Sim" : "Não", l.cnpjMei ? "Sim" : "Não"])];
    const text = rows.map((r) => r.join("\t")).join("\n");
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setNote("Não deu para copiar automaticamente. Selecione a lista e copie."); }
  }

  return <>
    <button type="button" className="leads-fab" onClick={() => setOpen(true)} aria-haspopup="dialog">
      Respostas <b>{leads?.length ?? "…"}</b>
    </button>
    {open && <div className="leads-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <section className="leads-panel" role="dialog" aria-modal="true" aria-labelledby="leads-title">
        <header>
          <div><span className="lead-label">● SÓ VOCÊ VÊ ESTA LISTA</span><h2 id="leads-title">Respostas do formulário</h2></div>
          <button type="button" className="close" aria-label="Fechar" onClick={() => setOpen(false)}>×</button>
        </header>
        {note && <p className="leads-note">{note}</p>}
        {leads === null ? <p className="leads-empty">Carregando…</p>
          : leads.length === 0 ? <p className="leads-empty">Ninguém respondeu ainda. Preencha o formulário do site para testar: a resposta aparece aqui na hora.</p>
          : <>
            <button type="button" className="cta leads-copy" onClick={copy}>{copied ? "Copiado" : "Copiar lista (cola no Excel)"}</button>
            <ul className="leads-list">{leads.map((l) => <li key={l.id}>
              <div className="leads-top"><b>{l.nome}</b><small>{fmtDate(l.createdAt)}</small></div>
              <dl>
                <dt>E-mail</dt><dd>{l.email}</dd>
                <dt>WhatsApp</dt><dd>{fmtPhone(l.whatsapp)}</dd>
                <dt>Instagram</dt><dd>@{l.instagram}</dd>
                <dt>Faturamento</dt><dd>{l.faturamento}</dd>
                <dt>Barbearia aberta</dt><dd>{l.barbeariaAberta ? "Sim" : "Não"}</dd>
                <dt>CNPJ/MEI</dt><dd>{l.cnpjMei ? "Sim" : "Não"}</dd>
              </dl>
            </li>)}</ul>
          </>}
      </section>
    </div>}
  </>;
}

createRoot(document.getElementById("root")!).render(<><Home /><Leads /></>);
