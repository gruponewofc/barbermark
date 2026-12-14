// Login da equipe (dono, recepção, barbeiro): e-mail + senha.
// POST { acao: "entrar", email, senha }
// POST { acao: "sair" }
import { eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { users } from "../../../../db/schema";
import { verifyPassword } from "../../../../lib/auth/crypto";
import { AuthError, emailOk, fail, ok, readJson, str } from "../../../../lib/auth/http";
import { clearCookie, createSession, destroySession } from "../../../../lib/auth/session";
import { CLOSED_SIGNUP } from "../../../../lib/auth/platform";
import { blocked, clientIp, hit } from "../../../../lib/auth/limit";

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
      // Contra quem tenta adivinhar senha: 8 erros por e-mail ou 30 por IP em 15 minutos travam por um tempo.
      const ip = clientIp(req), WINDOW = 15 * 60_000;
      const LOCKED = "Muitas tentativas erradas. Espere 15 minutos ou peça uma senha nova.";
      if (await blocked(db, `login:email:${email}`, 8, WINDOW) || await blocked(db, `login:ip:${ip}`, 30, WINDOW)) throw new AuthError(LOCKED, 429);
      const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const good = await verifyPassword(senha, u?.passwordHash ?? DUMMY);
      if (!u || !good) {
        await hit(db, `login:email:${email}`, 1000, WINDOW);
        await hit(db, `login:ip:${ip}`, 1000, WINDOW);
        throw new AuthError("E-mail ou senha incorretos.", 401);
      }
      return ok({ ok: true }, await createSession(db, { kind: "equipe", userId: u.id }));
    }

    // Não existe cadastro pelo site: a Barbermark cria o acesso de cada barbearia.
    if (acao === "cadastro") throw new AuthError(CLOSED_SIGNUP, 403);
    throw new AuthError("Ação desconhecida.");
  } catch (error) {
    return fail(error);
  }
}
