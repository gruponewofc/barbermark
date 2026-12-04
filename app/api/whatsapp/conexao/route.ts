// Conexão do WhatsApp da barbearia (só o dono): QR code, código pelo telefone e status.
// Funciona igual ao WhatsApp Web: o dono lê o QR code em "Aparelhos conectados".
import { getDb } from "../../../../db";
import { identify } from "../../../../lib/auth/session";
import { accessFor } from "../../../../lib/crm/store";
import { waPairCode, waQr } from "../../../../lib/whatsapp/provider";
import { getConnection, publicConnection, refreshStatus } from "../../../../lib/whatsapp/service";

async function owner(req: Request) {
  const db = getDb();
  const access = await accessFor(db, await identify(db, req));
  return access?.viewer.role === "dono" ? access.shop : null;
}

/** Status atual e, se ainda não conectou, um QR code novo (vale uns 40 segundos). */
export async function GET(req: Request) {
  const shop = await owner(req);
  if (!shop) return Response.json({ error: "Só o dono conecta o WhatsApp." }, { status: 403 });
  const db = getDb();
  const status = await refreshStatus(db, shop.id);
  const row = await getConnection(db, shop.id);
  if (!row) return Response.json({ connection: null });
  if (status === "conectado") return Response.json({ connection: publicConnection(row) });
  try {
    const qr = await waQr(row);
    return Response.json({ connection: publicConnection(row), qr: qr.image, needsPasskey: qr.needsPasskey });
  } catch (e) {
    return Response.json({ connection: publicConnection(row), error: e instanceof Error ? e.message : "Não foi possível gerar o QR code." });
  }
}

/** Conectar pelo código no telefone (para quando não dá para ler o QR code). */
export async function POST(req: Request) {
  const shop = await owner(req);
  if (!shop) return Response.json({ error: "Só o dono conecta o WhatsApp." }, { status: 403 });
  const { phone } = await req.json().catch(() => ({ phone: "" })) as { phone?: string };
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return Response.json({ error: "Digite o número do WhatsApp da barbearia com DDD." }, { status: 400 });
  const row = await getConnection(getDb(), shop.id);
  if (!row) return Response.json({ error: "Toque em Conectar WhatsApp primeiro." }, { status: 400 });
  try {
    const code = await waPairCode(row, digits);
    if (!code) return Response.json({ error: "O servidor não gerou o código. Tente pelo QR code." }, { status: 502 });
    return Response.json({ code });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Não foi possível gerar o código." }, { status: 502 });
  }
}
