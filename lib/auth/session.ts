// Sessões de login guardadas no D1. O navegador só tem o token (cookie HttpOnly);
// o banco guarda o hash, então um vazamento do banco não dá acesso a ninguém.
import { and, eq, gt } from "drizzle-orm";
import type { getDb } from "../../db";
import { sessions, users } from "../../db/schema";
import { randomToken, sha256 } from "./crypto";

type Db = ReturnType<typeof getDb>;
export const COOKIE = "bm_sessao";
const DAY = 86_400_000;
export const STAFF_DAYS = 30;
export const CLIENT_DAYS = 180;

export function readCookie(req: Request, name = COOKIE) {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(token: string, days: number) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${days * 86_400}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// Modo suporte: o administrador da Barbermark abre o painel de uma barbearia.
// O cookie só guarda qual barbearia; só vale para conta de administrador.
export const SUPPORT_COOKIE = "bm_suporte";
export const supportCookie = (shopId: string) => `${SUPPORT_COOKIE}=${shopId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${8 * 3600}`;
export const clearSupportCookie = () => `${SUPPORT_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function createSession(db: Db, s: { kind: "equipe"; userId: string } | { kind: "cliente"; shopId: string; clientId: string }) {
  const token = randomToken();
  const days = s.kind === "equipe" ? STAFF_DAYS : CLIENT_DAYS;
  const now = Date.now();
  await db.insert(sessions).values({
    id: await sha256(token), kind: s.kind, userId: s.kind === "equipe" ? s.userId : null,
    shopId: s.kind === "cliente" ? s.shopId : null, clientId: s.kind === "cliente" ? s.clientId : null,
    expiresAt: new Date(now + days * DAY).toISOString(), createdAt: new Date(now).toISOString(),
  });
  return sessionCookie(token, days);
}

export async function destroySession(db: Db, req: Request) {
  const token = readCookie(req);
  if (token) await db.delete(sessions).where(eq(sessions.id, await sha256(token)));
}

/** Quem está logado: equipe (conta com e-mail) ou cliente (de uma barbearia). */
export type Identity =
  | { kind: "equipe"; userId: string; email: string; name: string; viaChatGPT: boolean; supportShopId?: string | null }
  | { kind: "cliente"; shopId: string; clientId: string };

export async function identify(db: Db, req: Request): Promise<Identity | null> {
  const token = readCookie(req);
  if (token) {
    const [s] = await db.select().from(sessions)
      .where(and(eq(sessions.id, await sha256(token)), gt(sessions.expiresAt, new Date().toISOString()))).limit(1);
    if (s?.kind === "equipe" && s.userId) {
      const [u] = await db.select().from(users).where(eq(users.id, s.userId)).limit(1);
      if (u) return { kind: "equipe", userId: u.id, email: u.email, name: u.name, viaChatGPT: false, supportShopId: readCookie(req, SUPPORT_COOKIE) };
    }
    if (s?.kind === "cliente" && s.shopId && s.clientId) return { kind: "cliente", shopId: s.shopId, clientId: s.clientId };
  }
  // Hospedagem no ChatGPT Sites (versão atual): o login vem nos cabeçalhos, com e-mail verificado.
  const oai = req.headers.get("oai-authenticated-user-id");
  if (oai) {
    const email = (req.headers.get("oai-authenticated-user-email") ?? "").toLowerCase();
    return { kind: "equipe", userId: oai, email, name: email, viaChatGPT: true };
  }
  return null;
}
