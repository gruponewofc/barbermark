// Barbermark como plataforma: quem administra (o fundador e a equipe Barbermark).
// Não existe cadastro aberto: toda barbearia é criada no painel /admin.
import { env } from "cloudflare:workers";
import type { Identity } from "./session";

/** E-mails dos administradores da Barbermark, na variável ADMIN_EMAILS (separados por vírgula). */
export function adminEmails(): string[] {
  const raw = (env as unknown as { ADMIN_EMAILS?: string }).ADMIN_EMAILS ?? "";
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}
export const isAdminEmail = (email: string) => adminEmails().includes(email.trim().toLowerCase());
export const isAdmin = (id: Identity | null) => id?.kind === "equipe" && !id.viaChatGPT && isAdminEmail(id.email);
export const CLOSED_SIGNUP = "O acesso das barbearias é liberado pela Barbermark. Fale com a gente para contratar.";

/** Endereço das barbearias (APP_URL, ex.: https://app.barbermark.com.br). Sem ele, o do próprio pedido. */
export function appOrigin(req: Request) {
  const raw = ((env as unknown as { APP_URL?: string }).APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^/]+$/.test(raw) ? raw : new URL(req.url).origin;
}
