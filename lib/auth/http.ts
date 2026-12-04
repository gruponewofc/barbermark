// Ajudas comuns das rotas de login.
export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Lê o JSON do corpo, recusando pedidos de outro site e corpos grandes. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) throw new AuthError("Origem inválida.", 403);
  const text = await req.text();
  if (text.length > 4096) throw new AuthError("Dados muito longos.", 413);
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object") throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new AuthError("Dados inválidos.");
  }
}

export const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

export function fail(error: unknown) {
  if (error instanceof AuthError) return Response.json({ error: error.message }, { status: error.status });
  console.error("Falha no login Barbermark", error);
  return Response.json({ error: "Algo deu errado. Tente novamente." }, { status: 500 });
}

export function ok(body: unknown, cookie?: string) {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", ...(cookie ? { "Set-Cookie": cookie } : {}) } });
}

/** Teste local (127.0.0.1): mostra o código na tela quando o WhatsApp não está conectado. */
export const isLocal = (req: Request) => ["127.0.0.1", "localhost"].includes(new URL(req.url).hostname);
