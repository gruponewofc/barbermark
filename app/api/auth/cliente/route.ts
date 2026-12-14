// Login do cliente: pelo link da barbearia (/b/<slug>), com o número do WhatsApp
// e um código de 6 dígitos que chega pelo WhatsApp da própria barbearia.
// GET  ?b=<slug>                                         → nome da barbearia
// POST { acao: "codigo", b, telefone }                    → manda o código
// POST { acao: "confirmar", b, telefone, codigo, nome? }  → entra (cria o cadastro se for novo)
import { and, desc, eq, gt, isNotNull, isNull, like } from "drizzle-orm";
import { getDb } from "../../../../db";
import { barbershops, clients, loginCodes } from "../../../../db/schema";
import { sha256, sixDigits } from "../../../../lib/auth/crypto";
import { AuthError, fail, isLocal, ok, readJson, str } from "../../../../lib/auth/http";
import { createSession } from "../../../../lib/auth/session";
import { clientIp, hit } from "../../../../lib/auth/limit";
import { uuid } from "../../../../lib/crm/store";
import { samePhone } from "../../../../lib/whatsapp/inbound";
import { waSendText } from "../../../../lib/whatsapp/provider";
import { getConnection } from "../../../../lib/whatsapp/service";

const MIN = 60_000;

async function shopBySlug(slug: string) {
  if (!/^[a-z0-9-]{1,50}$/.test(slug)) return null;
  const [shop] = await getDb().select().from(barbershops).where(eq(barbershops.slug, slug)).limit(1);
  return shop && !shop.blockedAt ? shop : null;
}

const digits = (v: unknown) => str(v, 30).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
const codeHash = (shopId: string, phone: string, code: string) => sha256(`${shopId}:${phone}:${code}`);

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const busca = (params.get("busca") ?? "").trim().slice(0, 60).replace(/[%_]/g, "");
    if (busca) {
      if (busca.length < 3) return ok({ shops: [] });
      const rows = await getDb().select({ name: barbershops.name, slug: barbershops.slug }).from(barbershops)
        .where(and(like(barbershops.name, `%${busca}%`), isNotNull(barbershops.slug), isNull(barbershops.blockedAt))).limit(8);
      return ok({ shops: rows });
    }
    const shop = await shopBySlug(params.get("b") ?? "");
    if (!shop) throw new AuthError("Barbearia não encontrada. Confira o link.", 404);
    const conn = await getConnection(getDb(), shop.id);
    return ok({ name: shop.name, slug: shop.slug, themeColor: shop.themeColor ?? null, ready: conn?.status === "conectado" || isLocal(req) });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: Request) {
  try {
    const db = getDb();
    const body = await readJson(req);
    const shop = await shopBySlug(str(body.b, 50));
    if (!shop) throw new AuthError("Barbearia não encontrada. Confira o link.", 404);
    const phone = digits(body.telefone);
    if (phone.length < 10 || phone.length > 11) throw new AuthError("Digite seu WhatsApp com DDD.");
    const all = await db.select({ id: clients.id, phone: clients.phone }).from(clients).where(eq(clients.shopId, shop.id));
    const known = all.find((c) => samePhone(c.phone, phone));
    const now = Date.now();

    if (str(body.acao, 20) === "codigo") {
      const recent = await db.select().from(loginCodes)
        .where(and(eq(loginCodes.shopId, shop.id), eq(loginCodes.phone, phone), gt(loginCodes.createdAt, new Date(now - 60 * MIN).toISOString())))
        .orderBy(desc(loginCodes.createdAt));
      if (recent[0] && now - Date.parse(recent[0].createdAt) < MIN) throw new AuthError("Espere 1 minuto para pedir outro código.", 429);
      if (recent.length >= 5) throw new AuthError("Muitos códigos pedidos. Tente de novo daqui a uma hora.", 429);
      // Ninguém usa o WhatsApp da barbearia para mandar código para vários números (o número podia ser banido).
      await hit(db, `codigo:ip:${clientIp(req)}`, 8, 60 * MIN, "Muitos códigos pedidos deste aparelho. Tente de novo daqui a uma hora.");
      await hit(db, `codigo:loja:${shop.id}`, 120, 60 * MIN, "O app está recebendo muitos pedidos agora. Tente de novo em alguns minutos.");
      const code = sixDigits();
      await db.insert(loginCodes).values({ id: uuid(), shopId: shop.id, phone, codeHash: await codeHash(shop.id, phone, code),
        expiresAt: new Date(now + 10 * MIN).toISOString(), createdAt: new Date(now).toISOString() });
      const conn = await getConnection(db, shop.id);
      if (conn?.status === "conectado") {
        try {
          await waSendText(conn, phone, `${code} é o seu código para entrar no app da ${shop.name}. Ele vale por 10 minutos. Não passe para ninguém.`);
        } catch {
          throw new AuthError("Não conseguimos mandar o código agora. Tente de novo em instantes.", 502);
        }
        return ok({ sent: true, novo: !known });
      }
      // Sem WhatsApp conectado o código não tem como chegar. No teste local, ele aparece na tela.
      if (isLocal(req)) return ok({ sent: true, novo: !known, devCode: code });
      throw new AuthError("A barbearia ainda não ativou o app. Marque pelo WhatsApp dela.", 503);
    }

    if (str(body.acao, 20) === "confirmar") {
      const code = str(body.codigo, 10).replace(/\D/g, "");
      await hit(db, `confirmar:ip:${clientIp(req)}`, 30, 60 * MIN);
      const [last] = await db.select().from(loginCodes)
        .where(and(eq(loginCodes.shopId, shop.id), eq(loginCodes.phone, phone), isNull(loginCodes.usedAt), gt(loginCodes.expiresAt, new Date(now).toISOString())))
        .orderBy(desc(loginCodes.createdAt)).limit(1);
      if (!last || last.attempts >= 5) throw new AuthError("Código vencido. Peça um novo.", 401);
      if (last.codeHash !== (await codeHash(shop.id, phone, code))) {
        await db.update(loginCodes).set({ attempts: last.attempts + 1 }).where(eq(loginCodes.id, last.id));
        throw new AuthError(last.attempts >= 4 ? "Código errado muitas vezes. Peça um novo." : "Código errado. Confira no WhatsApp.", 401);
      }
      let clientId = known?.id;
      if (!clientId) {
        const nome = str(body.nome, 80);
        if (nome.length < 2) throw new AuthError("Digite seu nome para criar seu cadastro.");
        clientId = uuid();
        // Quem entra pelo app pediu o código pelo WhatsApp: aceita receber lembretes, salvo se desmarcar.
        await db.insert(clients).values({ id: clientId, shopId: shop.id, name: nome, phone, consent: body.aceita !== false, createdAt: new Date(now).toISOString() });
      }
      await db.update(loginCodes).set({ usedAt: new Date(now).toISOString() }).where(eq(loginCodes.id, last.id));
      return ok({ ok: true }, await createSession(db, { kind: "cliente", shopId: shop.id, clientId }));
    }
    throw new AuthError("Ação desconhecida.");
  } catch (error) {
    return fail(error);
  }
}
