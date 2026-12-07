"use client";

// Peças visuais das telas de login (mesmo visual do painel).
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { applyTheme } from "../../lib/theme";
import { BrandLogo } from "../painel/tema";
import { Effects, Icon } from "../effects";
import "../motion.css";
import "../painel/painel.css";
import "./auth.css";

/** color: cor da barbearia (no app do cliente). Sem cor, fica o verde Barbermark. */
export function AuthShell({ children, wide, color }: { children: ReactNode; wide?: boolean; color?: string | null }) {
  useEffect(() => { applyTheme(color ?? null); }, [color]);
  return <div className="pn au">
    <Effects />
    <main className={"au-box" + (wide ? " wide" : "")}>
      <Link href="/" className="au-logo"><BrandLogo width={150} /></Link>
      {children}
    </main>
  </div>;
}

export const formValue = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? "");

/** POST em JSON para as rotas de login; devolve o corpo ou lança o erro em português. */
export async function post<T = Record<string, unknown>>(url: string, body: unknown, method = "POST"): Promise<T> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Tente novamente.");
  return data;
}

export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Tente novamente."); } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export function ErrorLine({ text }: { text: string }) {
  return text ? <p className="au-error" role="alert"><Icon name="alert" /> {text}</p> : null;
}

export function PasswordInput({ name = "senha", label = "Senha", autoComplete = "current-password", hint }: { name?: string; label?: string; autoComplete?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  return <label>{label}
    <span className="au-pass">
      <input name={name} type={show ? "text" : "password"} required minLength={autoComplete === "new-password" ? 8 : 1} maxLength={200} autoComplete={autoComplete} />
      <button type="button" className="pn-icon-btn sm" aria-label={show ? "Esconder senha" : "Mostrar senha"} onClick={() => setShow(!show)}><Icon name="eye" /></button>
    </span>
    {hint && <small className="au-hint">{hint}</small>}
  </label>;
}
