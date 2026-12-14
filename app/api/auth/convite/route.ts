// Convite da equipe. Só o dono gera; a pessoa abre o link e cria a senha.
// O convite do DONO quem gera é a Barbermark (painel /admin), com role "dono".
// PUT  { role: "recepcao" | "barbeiro", refId }   (dono logado)  → { link }
// GET  ?t=<token>                                                 → dados do convite
// POST { t, nome?, senha }                                        → aceita e entra
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../../../db";
import { barbershops, invites, members, PENDING_OWNER, professionals, sessions, users } from "../../../../db/schema";
import { hashPassword, passwordProblem, randomToken, sha256 } from "../../../../lib/auth/crypto";
import { AuthError, fail, ok, readJson, str } from "../../../../lib/auth/http";
import { clientIp, hit } from "../../../../lib/auth/limit";
import { createSession, identify } from "../../../../lib/auth/session";
import { accessFor, getShopForUser, uuid } from "../../../../lib/crm/store";

const WEEK = 7 * 86_400_000;
const ROLE_NAME = { recepcao: "Recepção", barbeiro: "Barbeiro", dono: "Dono" } as const;

async function findInvite(token: string) {
  const db = getDb();
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const [inv] = await db.select().from(invites).where(eq(invites.id, await sha256(token))).limit(1);
  if (!inv || inv.usedAt || Date.parse(inv.expiresAt) < Date.now()) return null;
  return inv;
}

async function refFor(role: string, shopId: string, refId: string) {
  const db = getDb();
  if (role === "dono") {
    const [shop] = await db.select().from(barbershops).where(eq(barbershops.id, refId)).limit(1);
    return shop && shop.id === shopId ? { name: shop.name, email: null, userId: shop.ownerUserId.startsWith(PENDING_OWNER) ? null : shop.ownerUserId } : null;
  }
  if (role === "recepcao") {
    const [m] = await db.select().from(members).where(and(eq(members.id, refId), eq(members.shopId, shopId))).limit(1);
    return m ? { name: m.name, email: m.email, userId: m.userId } : null;
  }
  const [p] = await db.select().from(professionals).where(and(eq(professionals.id, refId), eq(professionals.shopId, shopId), isNull(professionals.removedAt))).limit(1);
  return p ? { name: p.name, email: p.email, userId: p.userId } : null;
}

export async function PUT(req: Request) {
  try {
    const db = getDb();
    const access = await accessFor(db, await identify(db, req));
    if (access?.viewer.role !== "dono") throw new AuthError("Só o dono convida a equipe.", 403);
    const body = await readJson(req);
    const role = str(body.role, 20);
    if (role !== "recepcao" && role !== "barbeiro") throw new AuthError("Escolha recepção ou barbeiro.");
    const refId = str(body.refId, 64);
    const ref = await refFor(role, access.shop.id, refId);
    if (!ref) throw new AuthError("Pessoa não encontrada na equipe.");
    const email = (ref.email ?? "").toLowerCase();
    if (!email) throw new AuthError("Cadastre o e-mail dessa pessoa antes de mandar o convite.");
    // Um convite novo invalida os anteriores dessa pessoa.
    await db.update(invites).set({ usedAt: new Date().toISOString() }).where(and(eq(invites.refId, refId), isNull(invites.usedAt)));
    const token = randomToken();
    await db.insert(invites).values({ id: await sha256(token), shopId: access.shop.id, role, refId, email, expiresAt: new Date(Date.now() + WEEK).toISOString(), createdAt: new Date().toISOString() });
    return ok({ link: `${new URL(req.url).origin}/convite/${token}`, name: ref.name, email, role: ROLE_NAME[role] });
  } catch (error) {
    return fail(error);
  }
}

export async function GET(req: Request) {
  try {
    const inv = await findInvite(new URL(req.url).searchParams.get("t") ?? "");
    if (!inv) throw new AuthError("Esse convite não vale mais. Peça um novo para o dono da barbearia.", 404);
    const db = getDb();
    const [[shop], ref, [account]] = await Promise.all([
      db.select().from(barbershops).where(eq(barbershops.id, inv.shopId)).limit(1),
      refFor(inv.role, inv.shopId, inv.refId),
      db.select({ id: users.id }).from(users).where(eq(users.email, inv.email)).limit(1),
    ]);
    if (!shop || !ref) throw new AuthError("Esse convite não vale mais.", 404);
    return ok({ shop: shop.name, role: ROLE_NAME[inv.role as keyof typeof ROLE_NAME], name: inv.name || ref.name, email: inv.email, hasAccount: !!account, owner: inv.role === "dono" });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: Request) {
  try {
    const db = getDb();
    const body = await readJson(req);
    await hit(db, `convite:ip:${clientIp(req)}`, 20, 3_600_000);
    const inv = await findInvite(str(body.t, 80));
    if (!inv) throw new AuthError("Esse convite não vale mais. Peça um novo para o dono da barbearia.", 404);
    const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
    const weak = passwordProblem(senha);
    if (weak) throw new AuthError(weak);
    let [u] = await db.select().from(users).where(eq(users.email, inv.email)).limit(1);
    if (u) {
      // Cada conta fica numa barbearia só: evita o barbeiro cair no painel errado
      // e impede que um dono troque a senha de alguém de outra barbearia.
      const own = await getShopForUser(db, u.id);
      const [m] = await db.select().from(members).where(eq(members.userId, u.id)).limit(1);
      const [p] = await db.select().from(professionals).where(and(eq(professionals.userId, u.id), isNull(professionals.removedAt))).limit(1);
      const ownOk = inv.role === "dono" && own?.id === inv.shopId; // dono trocando a senha
      if ((own && !ownOk) || [m?.shopId, p?.shopId].some((s) => s && s !== inv.shopId) || (inv.role === "dono" && (m || p))) {
        throw new AuthError("Esse e-mail já tem acesso a outra barbearia. Peça para o dono usar outro e-mail.", 409);
      }
      // Link novo do dono = senha nova (é assim que a equipe recupera a senha esquecida).
      await db.update(users).set({ passwordHash: await hashPassword(senha) }).where(eq(users.id, u.id));
      await db.delete(sessions).where(eq(sessions.userId, u.id));
    } else {
      const ref = await refFor(inv.role, inv.shopId, inv.refId);
      const id = uuid();
      await db.insert(users).values({ id, email: inv.email, name: str(body.nome, 80) || inv.name || (inv.role === "dono" ? "" : ref?.name) || inv.email, passwordHash: await hashPassword(senha), createdAt: new Date().toISOString() });
      [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    }
    if (inv.role === "dono") {
      const [shop] = await db.select().from(barbershops).where(eq(barbershops.id, inv.shopId)).limit(1);
      if (!shop || (!shop.ownerUserId.startsWith(PENDING_OWNER) && shop.ownerUserId !== u.id)) throw new AuthError("Esse convite não vale mais.", 404);
      await db.update(barbershops).set({ ownerUserId: u.id }).where(eq(barbershops.id, inv.shopId));
    } else if (inv.role === "recepcao") await db.update(members).set({ userId: u.id }).where(and(eq(members.id, inv.refId), eq(members.shopId, inv.shopId)));
    else await db.update(professionals).set({ userId: u.id }).where(and(eq(professionals.id, inv.refId), eq(professionals.shopId, inv.shopId)));
    await db.update(invites).set({ usedAt: new Date().toISOString() }).where(eq(invites.id, inv.id));
    return ok({ ok: true }, await createSession(db, { kind: "equipe", userId: u.id }));
  } catch (error) {
    return fail(error);
  }
}
