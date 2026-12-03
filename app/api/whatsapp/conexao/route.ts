// Conexão do WhatsApp da barbearia (só o dono): QR code, código pelo telefone e status.
import { getDb } from "../../../../db";
import { resolveAccess } from "../../../../lib/crm/store";
import { credentials, getConnection, publicConnection, refreshStatus } from "../../../../lib/whatsapp/service";
import { phoneCode, qrCode } from "../../../../lib/whatsapp/zapi";

async function owner(req: Request) {
  const user = req.headers.get("oai-authenticated-user-id");
  if (!user) return null;
  const access = await resolveAccess(getDb(), user, req.headers.get("oai-authenticated-user-email"));
  return access?.viewer.role === "dono" ? access.shop : null;
}

/** Status atual e, se ainda não conectou, um QR code novo (vale 20 segundos). */
export async function GET(req: Request) {
  const shop = await owner(req);
  if (!shop) return Response.json({ error: "Só o dono conecta o WhatsApp." }, { status: 403 });
  const db = getDb();
  const status = await refreshStatus(db, shop.id);
  const row = await getConnection(db, shop.id);
  if (!row) return Response.json({ connection: null });
  if (status === "conectado") return Response.json({ connection: publicConnection(row) });
  try {
    const qr = await qrCode(credentials(row));
    return Response.json({ connection: publicConnection(row), qr: qr.image, needsPasskey: qr.needsPasskey });
  } catch (e) {
    return Response.json({ connection: publicConnection(row), error: e instanceof Error ? e.message : "Não foi possível gerar o QR code." });
  }
}

/** Conectar pelo código no telefone (para celulares que pedem chave de acesso em vez do QR). */
export async function POST(req: Request) {
  const shop = await owner(req);
  if (!shop) return Response.json({ error: "Só o dono conecta o WhatsApp." }, { status: 403 });
  const { phone } = await req.json().catch(() => ({ phone: "" })) as { phone?: string };
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return Response.json({ error: "Digite o número do WhatsApp da barbearia com DDD." }, { status: 400 });
  const row = await getConnection(getDb(), shop.id);
  if (!row) return Response.json({ error: "Salve os dados da Z-API primeiro." }, { status: 400 });
  try {
    return Response.json({ code: await phoneCode(credentials(row), digits) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Não foi possível gerar o código." }, { status: 502 });
  }
}
