// Arquivos das conversas (fotos, vídeos, áudios e documentos), guardados no R2.
// Cada arquivo fica numa pasta da barbearia e só ela consegue abrir.
import { env } from "cloudflare:workers";
import { getDb } from "../../../../db";
import { identify } from "../../../../lib/auth/session";
import { accessFor } from "../../../../lib/crm/store";

const MAX = 20 * 1024 * 1024;

// Só estes tipos abrem dentro do navegador. Qualquer outro (HTML, SVG, scripts…) é baixado como arquivo,
// senão alguém poderia mandar uma "página" que roda código com o login de quem abrir.
const INLINE = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
  "audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/webm", "audio/wav", "audio/x-m4a", "audio/amr",
  "video/mp4", "video/webm", "video/quicktime", "video/3gpp",
  "application/pdf",
]);
const baseMime = (m: string) => m.split(";")[0].trim().toLowerCase();

async function shopOf(req: Request) {
  const db = getDb();
  const access = await accessFor(db, await identify(db, req));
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
  const mime = INLINE.has(baseMime(file.type)) ? baseMime(file.type) : "application/octet-stream";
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
  const type = baseMime(object.httpMetadata?.contentType ?? "");
  const name = (key.split("/").pop() ?? "arquivo").replace(/^[0-9a-f-]{36}-/, "").replace(/[^\w.-]+/g, "_");
  headers.set("Content-Type", INLINE.has(type) ? type : "application/octet-stream");
  headers.set("Content-Disposition", `${INLINE.has(type) ? "inline" : "attachment"}; filename="${name}"`);
  headers.set("Cache-Control", "private, max-age=86400");
  headers.set("X-Content-Type-Options", "nosniff");
  // Mesmo que algo passe, o arquivo abre isolado: sem scripts e sem acesso ao login.
  // (O PDF fica de fora do sandbox: o leitor de PDF do navegador não abre dentro dele e já roda isolado.)
  if (type !== "application/pdf") headers.set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  return new Response(object.body, { headers });
}
