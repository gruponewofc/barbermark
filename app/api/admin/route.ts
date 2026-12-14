import { env } from "cloudflare:workers";
// Painel Barbermark (administração da plataforma). Só os e-mails em ADMIN_EMAILS.
// GET                                                      → barbearias + configurações
// POST { acao: "primeiro_acesso", nome, email, senha }     → cria a conta do administrador
// POST { acao: "nova_barbearia", barbearia, dono, email, senha? }
//      → cria a barbearia já liberada. Com senha: o dono entra na hora. Sem senha: link para ele criar.
// POST { acao: "link_dono", shopId }                       → link novo do dono
// POST { acao: "senha_dono", shopId, senha }               → define a senha do dono (senha esquecida)
// POST { acao: "bloquear", shopId, bloquear }              → bloqueia/libera o acesso
// POST { acao: "suporte", shopId } / { acao: "sair_suporte" } → abre o painel da barbearia como dono
// Não existe cadastro pelo site: só aqui nasce barbearia nova.
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { sessions } from "../../../db/schema";
import { getDb } from "../../../db";
import { barbershops, clients, crmSettings, invites, members, PENDING_OWNER, professionals, users } from "../../../db/schema";
import { DEFAULT_TEMPLATES } from "../../../lib/crm/engine";
import { hashPassword, passwordProblem, randomToken, sha256 } from "../../../lib/auth/crypto";
import { AuthError, emailOk, fail, ok, readJson, str } from "../../../lib/auth/http";
import { clientIp, hit, sameSecret } from "../../../lib/auth/limit";
import { appOrigin, isAdmin, isAdminEmail } from "../../../lib/auth/platform";
import { clearSupportCookie, createSession, identify, supportCookie } from "../../../lib/auth/session";
import { getShopForUser, uniqueSlug, uuid } from "../../../lib/crm/store";

const WEEK = 7 * 86_400_000;
type Db = ReturnType<typeof getDb>;

async function requireAdmin(db: Db, req: Request) {
  const id = await identify(db, req);
  if (!id) throw new AuthError("Entre com a sua conta de administrador.", 401);
  if (!isAdmin(id)) throw new AuthError("Essa área é só da equipe Barbermark.", 403);
  return id;
}

async function ownerLink(db: Db, req: Request, shopId: string, email: string, name: string) {
  await db.update(invites).set({ usedAt: new Date().toISOString() }).where(and(eq(invites.shopId, shopId), eq(invites.role, "dono"), isNull(invites.usedAt)));
  const token = randomToken();
  await db.insert(invites).values({ id: await sha256(token), shopId, role: "dono", refId: shopId, email, name, expiresAt: new Date(Date.now() + WEEK).toISOString(), createdAt: new Date().toISOString() });
  return `${appOrigin(req)}/convite/${token}`;
}

async function list(db: Db) {
  const shops = await db.select().from(barbershops).orderBy(desc(barbershops.createdAt));
  const ownerIds = shops.map((s) => s.ownerUserId).filter((x) => !x.startsWith(PENDING_OWNER));
  const [owners, pending, clientCounts, teamCounts] = await Promise.all([
    ownerIds.length ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ownerIds)) : [],
    db.select().from(invites).where(and(eq(invites.role, "dono"), isNull(invites.usedAt))).orderBy(desc(invites.createdAt)),
    db.select({ shopId: clients.shopId, n: sql<number>`count(*)` }).from(clients).groupBy(clients.shopId),
    db.select({ shopId: professionals.shopId, n: sql<number>`count(*)` }).from(professionals).where(isNull(professionals.removedAt)).groupBy(professionals.shopId),
  ]);
  return shops.map((s) => {
    const o = owners.find((u) => u.id === s.ownerUserId);
    const inv = pending.find((i) => i.shopId === s.id);
    return {
      id: s.id, name: s.name, slug: s.slug, createdAt: s.createdAt, blockedAt: s.blockedAt,
      owner: o ? { name: o.name, email: o.email } : null,
      pending: !o ? { email: inv?.email ?? null, name: inv?.name ?? null, expiresAt: inv?.expiresAt ?? null } : null,
      clients: Number(clientCounts.find((c) => c.shopId === s.id)?.n ?? 0),
      team: Number(teamCounts.find((c) => c.shopId === s.id)?.n ?? 0),
    };
  });
}

export async function GET(req: Request) {
  try {
    const db = getDb();
    const id = await requireAdmin(db, req);
    return ok({ appOrigin: appOrigin(req), me: { name: id.kind === "equipe" ? id.name : "", email: id.kind === "equipe" ? id.email : "" }, shops: await list(db) });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: Request) {
  try {
    const db = getDb();
    const body = await readJson(req);
    const acao = str(body.acao, 30);

    if (acao === "primeiro_acesso") {
      const email = str(body.email).toLowerCase(), nome = str(body.nome, 80);
      const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
      await hit(db, `primeiro:ip:${clientIp(req)}`, 5, 60 * 60_000);
      // Sem o código de instalação (segredo ADMIN_SETUP_CODE, só o fundador tem), ninguém cria a conta de
      // administrador, nem quem descobrir o e-mail do fundador antes dele entrar a primeira vez.
      const setup = (env as unknown as { ADMIN_SETUP_CODE?: string }).ADMIN_SETUP_CODE ?? "";
      if (setup.length < 12) throw new AuthError("O primeiro acesso está desligado. Fale com quem instalou o sistema.", 403);
      if (!sameSecret(str(body.codigo, 200), setup)) throw new AuthError("Código de instalação errado.", 403);
      if (!emailOk(email) || !isAdminEmail(email)) throw new AuthError("Esse e-mail não é de administrador da Barbermark.", 403);
      const weak = senha.length < 12 ? "A senha do administrador precisa ter pelo menos 12 caracteres." : passwordProblem(senha);
      if (weak) throw new AuthError(weak);
      const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (exists) throw new AuthError("Essa conta já existe. Entre pela tela de login.", 409);
      const uid = uuid();
      await db.insert(users).values({ id: uid, email, name: nome || "Barbermark", passwordHash: await hashPassword(senha), createdAt: new Date().toISOString() });
      return ok({ ok: true }, await createSession(db, { kind: "equipe", userId: uid }));
    }

    await requireAdmin(db, req);
    const shopId = str(body.shopId, 64);
    const shopRow = async () => {
      const [s] = await db.select().from(barbershops).where(eq(barbershops.id, shopId)).limit(1);
      if (!s) throw new AuthError("Barbearia não encontrada.", 404);
      return s;
    };

    if (acao === "nova_barbearia") {
      const name = str(body.barbearia, 80), dono = str(body.dono, 80), email = str(body.email).toLowerCase();
      if (name.length < 2) throw new AuthError("Digite o nome da barbearia.");
      if (dono.length < 2) throw new AuthError("Digite o nome do dono.");
      if (!emailOk(email)) throw new AuthError("Digite o e-mail do dono.");
      if (isAdminEmail(email)) throw new AuthError("Esse e-mail é de administrador. Use o e-mail do dono da barbearia.");
      const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
      if (senha) { const weak = passwordProblem(senha); if (weak) throw new AuthError(weak); }
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (u) {
        const [own, [m], [p]] = await Promise.all([getShopForUser(db, u.id),
          db.select({ id: members.id }).from(members).where(eq(members.userId, u.id)).limit(1),
          db.select({ id: professionals.id }).from(professionals).where(and(eq(professionals.userId, u.id), isNull(professionals.removedAt))).limit(1)]);
        if (own || m || p) throw new AuthError("Esse e-mail já tem acesso a uma barbearia. Use outro e-mail para o dono.", 409);
      }
      const id = uuid();
      // Com senha: a conta do dono nasce pronta e já ligada à barbearia.
      let ownerId = PENDING_OWNER + id;
      if (senha) {
        ownerId = u?.id ?? uuid();
        if (u) await db.update(users).set({ name: dono, passwordHash: await hashPassword(senha) }).where(eq(users.id, u.id));
        else await db.insert(users).values({ id: ownerId, email, name: dono, passwordHash: await hashPassword(senha), createdAt: new Date().toISOString() });
      }
      await db.batch([
        db.insert(barbershops).values({ id, ownerUserId: ownerId, name, slug: await uniqueSlug(db, name), createdAt: new Date().toISOString() }),
        db.insert(crmSettings).values({ shopId: id, reminderTemplate: DEFAULT_TEMPLATES.reminder, returnTemplate: DEFAULT_TEMPLATES.return, birthdayTemplate: DEFAULT_TEMPLATES.birthday }),
      ]);
      const loginUrl = `${appOrigin(req)}/entrar`;
      return ok({ link: senha ? null : await ownerLink(db, req, id, email, dono), login: senha ? { url: loginUrl, email } : null, shops: await list(db) });
    }
    if (acao === "link_dono") {
      const s = await shopRow();
      let email = "", name = "";
      if (s.ownerUserId.startsWith(PENDING_OWNER)) {
        const [inv] = await db.select().from(invites).where(and(eq(invites.shopId, s.id), eq(invites.role, "dono"))).orderBy(desc(invites.createdAt)).limit(1);
        email = inv?.email ?? ""; name = inv?.name ?? "";
      } else {
        const [o] = await db.select().from(users).where(eq(users.id, s.ownerUserId)).limit(1);
        email = o?.email ?? ""; name = o?.name ?? "";
      }
      if (!email) throw new AuthError("Essa barbearia não tem e-mail do dono.");
      return ok({ link: await ownerLink(db, req, s.id, email, name), shops: await list(db) });
    }
    if (acao === "senha_dono") {
      const s = await shopRow();
      if (s.ownerUserId.startsWith(PENDING_OWNER)) throw new AuthError("O dono ainda não criou a conta. Mande o link de acesso para ele.");
      const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
      const weak = passwordProblem(senha);
      if (weak) throw new AuthError(weak);
      await db.update(users).set({ passwordHash: await hashPassword(senha) }).where(eq(users.id, s.ownerUserId));
      await db.delete(sessions).where(eq(sessions.userId, s.ownerUserId)); // desconecta os outros aparelhos
      const [o] = await db.select({ email: users.email }).from(users).where(eq(users.id, s.ownerUserId)).limit(1);
      return ok({ login: { url: `${appOrigin(req)}/entrar`, email: o?.email ?? "" }, shops: await list(db) });
    }
    if (acao === "suporte") {
      const s = await shopRow();
      return ok({ ok: true, shop: s.name }, supportCookie(s.id));
    }
    if (acao === "sair_suporte") return ok({ ok: true }, clearSupportCookie());
    if (acao === "bloquear") {
      const s = await shopRow();
      await db.update(barbershops).set({ blockedAt: body.bloquear === true ? new Date().toISOString() : null }).where(eq(barbershops.id, s.id));
      return ok({ shops: await list(db) });
    }
    throw new AuthError("Ação desconhecida.");
  } catch (error) {
    return fail(error);
  }
}
