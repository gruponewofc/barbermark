import { z } from "zod";
import { getDb } from "../../../db";
import { leads } from "../../../db/schema";
import { revenues } from "../../../lib/lead-fields";
import { clientIp, hit } from "../../../lib/auth/limit";

const schema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(30).transform((s) => s.replace(/\D/g, "")).refine((s) => /^\d{10,11}$/.test(s)),
  instagram: z.string().trim().regex(/^@?[\w.]{1,30}$/).transform((s) => s.replace(/^@/, "")),
  revenue: z.string().refine((s) => revenues.some((entry) => entry.value === s)),
  open: z.enum(["sim", "nao"]),
  registration: z.enum(["sim", "nao"]),
});

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) {
    return Response.json({ error: "Origem inválida." }, { status: 403 });
  }
  const body = await req.text();
  if (body.length > 4096) return Response.json({ error: "Dados muito longos." }, { status: 413 });
  let payload: unknown;
  try { payload = JSON.parse(body); }
  catch { return Response.json({ error: "Dados inválidos." }, { status: 400 }); }
  const result = schema.safeParse(payload);
  if (!result.success) return Response.json({ error: "Confira os campos e tente novamente." }, { status: 400 });
  try {
    await hit(getDb(), `lead:ip:${clientIp(req)}`, 5, 3_600_000);
  } catch {
    return Response.json({ error: "Muitos envios. Tente de novo mais tarde." }, { status: 429 });
  }
  try {
    await getDb().insert(leads).values({ ...result.data, createdAt: new Date().toISOString() }).onConflictDoNothing();
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("Falha ao gravar solicitação Barbermark", error instanceof Error ? error.name : "erro");
    return Response.json({ error: "Não conseguimos registrar sua solicitação. Tente novamente." }, { status: 503 });
  }
}
