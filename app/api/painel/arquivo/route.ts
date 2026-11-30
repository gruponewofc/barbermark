// Arquivos das conversas (fotos, vídeos, áudios e documentos), guardados no R2.
// Cada arquivo fica numa pasta da barbearia e só ela consegue abrir.
import { env } from "cloudflare:workers";
import { getDb } from "../../../../db";
import { resolveAccess } from "../../../../lib/crm/store";

const MAX = 20 * 1024 * 1024;

async function shopOf(req: Request) {
  const user = req.headers.get("oai-authenticated-user-id");
  if (!user) return null;
  const access = await resolveAccess(getDb(), user, req.headers.get("oai-authenticated-user-email"));
  return access?.shop ?? null;
}

export async function POST(req: Request) {
  const shop = await shopOf(req);
  if (!shop) return Response.json({ error: "Faça login para enviar arquivos." }, { status: 401 });
  if (!env.BUCKET) return Response.json({ error: "O armazenamento de arquivos ainda não foi configurado." }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Nenhum arquivo enviado." }, { status: 400 });
  if (file.size > MAX) return Response.json({ error: "O arquivo passa de 20 MB." }, { status: 413 });
  const safe = file.name.normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-80) || "arquivo";
  const key = `${shop.id}/${crypto.randomUUID()}-${safe}`;
  const mime = file.type || "application/octet-stream";
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: mime } });
  return Response.json({ url: `/api/painel/arquivo?k=${encodeURIComponent(key)}`, name: file.name.slice(0, 200), size: file.size, mime });
}

export async function GET(req: Request) {
  const shop = await shopOf(req);
  if (!shop) return new Response("Não autorizado.", { status: 401 });
  const key = new URL(req.url).searchParams.get("k") ?? "";
  if (!key.startsWith(shop.id + "/") || !env.BUCKET) return new Response("Não encontrado.", { status: 404 });
  const object = await env.BUCKET.get(key);
  if (!object) return new Response("Não encontrado.", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "private, max-age=86400");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(object.body, { headers });
}
