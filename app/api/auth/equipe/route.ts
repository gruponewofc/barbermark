// Login da equipe (dono, recepção, barbeiro): e-mail + senha.
// POST { acao: "entrar", email, senha }
// POST { acao: "cadastro", nome, email, senha, barbearia }  → cria a conta do DONO e a barbearia
// POST { acao: "sair" }
import { eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { users } from "../../../../db/schema";
import { hashPassword, passwordProblem, verifyPassword } from "../../../../lib/auth/crypto";
import { AuthError, emailOk, fail, ok, readJson, str } from "../../../../lib/auth/http";
import { clearCookie, createSession, destroySession } from "../../../../lib/auth/session";
import { createShop, uuid } from "../../../../lib/crm/store";

// Hash de mentira para o tempo de resposta não revelar se o e-mail existe.
const DUMMY = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export async function POST(req: Request) {
  try {
    const db = getDb();
    const body = await readJson(req);
    const acao = str(body.acao, 20);
    if (acao === "sair") {
      await destroySession(db, req);
      return ok({ ok: true }, clearCookie());
    }
    const email = str(body.email).toLowerCase();
    const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
    if (!emailOk(email)) throw new AuthError("Digite um e-mail válido.");

    if (acao === "entrar") {
      const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const good = await verifyPassword(senha, u?.passwordHash ?? DUMMY);
      if (!u || !good) throw new AuthError("E-mail ou senha incorretos.", 401);
      return ok({ ok: true }, await createSession(db, { kind: "equipe", userId: u.id }));
    }

    if (acao === "cadastro") {
      const nome = str(body.nome, 80);
      const barbearia = str(body.barbearia, 80);
      if (!nome) throw new AuthError("Digite seu nome.");
      if (!barbearia) throw new AuthError("Digite o nome da barbearia.");
      const weak = passwordProblem(senha);
      if (weak) throw new AuthError(weak);
      const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (exists) throw new AuthError("Já existe uma conta com esse e-mail. Entre com a sua senha.", 409);
      const id = uuid();
      await db.insert(users).values({ id, email, name: nome, passwordHash: await hashPassword(senha), createdAt: new Date().toISOString() });
      // Quem cria a conta por aqui é o dono: a barbearia nasce junto.
      await createShop(db, id, barbearia);
      return ok({ ok: true }, await createSession(db, { kind: "equipe", userId: id }));
    }
    throw new AuthError("Ação desconhecida.");
  } catch (error) {
    return fail(error);
  }
}
