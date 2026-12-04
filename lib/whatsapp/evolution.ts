// Cliente do Evolution API v2 (servidor de WhatsApp da Barbermark, numa VPS).
// Rotas conferidas no código-fonte (github.com/evolution-foundation/evolution-api):
//   POST   /instance/create                 { instanceName, integration, qrcode, webhook }
//   GET    /instance/connect/{nome}?number= → { base64, code, pairingCode, count }
//   GET    /instance/connectionState/{nome} → { instance: { state: open | connecting | close } }
//   GET    /instance/fetchInstances?instanceName=
//   DELETE /instance/logout/{nome}
//   POST   /webhook/set/{nome}              { webhook: { enabled, url, byEvents, base64, events } }
//   POST   /message/sendText/{nome}         { number, text }
//   POST   /message/sendMedia/{nome}        { number, mediatype, mimetype, caption, media, fileName }
//   POST   /message/sendWhatsAppAudio/{nome} { number, audio }
//   POST   /message/sendLocation/{nome}     { number, latitude, longitude, name, address }
// Autenticação: cabeçalho "apikey" com a chave global do servidor (só fica no servidor da Barbermark).
import { env } from "cloudflare:workers";
import type { OutgoingAttachment, SendResult } from "./zapi";

export type EvoConfig = { url: string; apiKey: string };

export class EvolutionError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

/** Endereço e chave do servidor, nas variáveis EVOLUTION_URL e EVOLUTION_API_KEY. */
export function config(): EvoConfig {
  const e = env as unknown as { EVOLUTION_URL?: string; EVOLUTION_API_KEY?: string };
  const url = (e.EVOLUTION_URL ?? "").replace(/\/+$/, "");
  if (!url || !e.EVOLUTION_API_KEY) throw new EvolutionError("O servidor de WhatsApp da Barbermark ainda não foi configurado.", 503);
  return { url, apiKey: e.EVOLUTION_API_KEY };
}
export function enabled() {
  try { config(); return true; } catch { return false; }
}

async function call<T>(c: EvoConfig, method: string, path: string, body?: unknown, f: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await f(`${c.url}${path}`, {
      method,
      headers: { "Content-Type": "application/json", apikey: c.apiKey },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    throw new EvolutionError(timeout ? "O servidor de WhatsApp demorou demais para responder. Tente de novo." : "Não foi possível falar com o servidor de WhatsApp agora. Tente de novo em instantes.", 0);
  }
  const text = await res.text();
  let data: unknown = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* resposta em texto */ }
  if (!res.ok) {
    const r = (data ?? {}) as { response?: { message?: unknown }; message?: unknown; error?: unknown };
    const raw = r.response?.message ?? r.message ?? r.error ?? `HTTP ${res.status}`;
    const text = Array.isArray(raw) ? raw.map((x) => typeof x === "object" ? JSON.stringify(x) : String(x)).join(", ") : String(raw);
    if (/connection closed|not connected|does not exist/i.test(text) && res.status !== 403) {
      throw new EvolutionError("O WhatsApp da barbearia está desconectado. Conecte de novo pelo QR code em WhatsApp.", res.status);
    }
    if (/"exists":\s*false/.test(text)) throw new EvolutionError("Esse número não tem WhatsApp.", res.status);
    throw new EvolutionError(`O servidor de WhatsApp recusou: ${text}`, res.status);
  }
  return data as T;
}

/** Número só com dígitos e com o 55 do Brasil. */
export function toNumber(phone: string) {
  const d = phone.replace(/\D/g, "");
  return d.startsWith("55") && d.length >= 12 ? d : `55${d}`;
}
const stripDataUrl = (v: string) => v.startsWith("data:") ? v.slice(v.indexOf(",") + 1) : v;
const mimeOf = (v: string, fallback: string) => v.startsWith("data:") ? v.slice(5, v.indexOf(";")) || fallback : fallback;
const idOf = (r: { key?: { id?: string } } | null): SendResult => ({ messageId: r?.key?.id ?? null });

export const WEBHOOK_EVENTS = ["MESSAGES_UPSERT", "CONNECTION_UPDATE"];

/** Cria a instância da barbearia já apontando o webhook para o Barbermark. */
export async function createInstance(c: EvoConfig, name: string, webhookUrl: string, f?: typeof fetch) {
  return call<{ hash?: string; qrcode?: { base64?: string; pairingCode?: string | null } }>(c, "POST", "/instance/create", {
    instanceName: name, integration: "WHATSAPP-BAILEYS", qrcode: true,
    webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: true, events: WEBHOOK_EVENTS },
  }, f);
}

export const setWebhook = (c: EvoConfig, name: string, webhookUrl: string, f?: typeof fetch) =>
  call<unknown>(c, "POST", `/webhook/set/${encodeURIComponent(name)}`, { webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: true, events: WEBHOOK_EVENTS } }, f);

/** QR code (ou código para digitar no celular, quando passa o número). */
export async function connect(c: EvoConfig, name: string, phone?: string, f?: typeof fetch) {
  const q = phone ? `?number=${toNumber(phone)}` : "";
  const r = await call<{ base64?: string; pairingCode?: string | null; instance?: { state?: string }; error?: boolean; message?: string }>(c, "GET", `/instance/connect/${encodeURIComponent(name)}${q}`, undefined, f);
  if (r?.error) throw new EvolutionError(String(r.message ?? "Não foi possível gerar o QR code."), 400);
  return { qr: r?.base64 ?? null, pairingCode: r?.pairingCode ?? null, connected: r?.instance?.state === "open" };
}

export async function status(c: EvoConfig, name: string, f?: typeof fetch): Promise<{ connected: boolean; phone?: string | null }> {
  const r = await call<{ instance?: { state?: string } }>(c, "GET", `/instance/connectionState/${encodeURIComponent(name)}`, undefined, f);
  const connected = r?.instance?.state === "open";
  if (!connected) return { connected };
  // O número conectado vem na lista de instâncias (ownerJid = 5511999999999@s.whatsapp.net).
  try {
    const list = await call<{ ownerJid?: string; name?: string }[]>(c, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`, undefined, f);
    const jid = (Array.isArray(list) ? list : []).find((i) => !i.name || i.name === name)?.ownerJid ?? "";
    return { connected, phone: jid ? jid.split("@")[0] : null };
  } catch {
    return { connected };
  }
}

export const logout = (c: EvoConfig, name: string, f?: typeof fetch) => call<unknown>(c, "DELETE", `/instance/logout/${encodeURIComponent(name)}`, undefined, f);

export async function sendText(c: EvoConfig, name: string, phone: string, text: string, f?: typeof fetch): Promise<SendResult> {
  return idOf(await call(c, "POST", `/message/sendText/${encodeURIComponent(name)}`, { number: toNumber(phone), text }, f));
}

export async function sendAttachment(c: EvoConfig, name: string, phone: string, a: OutgoingAttachment, f?: typeof fetch): Promise<SendResult> {
  const number = toNumber(phone);
  const path = (route: string) => `/message/${route}/${encodeURIComponent(name)}`;
  switch (a.type) {
    case "audio": return idOf(await call(c, "POST", path("sendWhatsAppAudio"), { number, audio: stripDataUrl(a.data) }, f));
    case "location": return idOf(await call(c, "POST", path("sendLocation"), { number, latitude: a.latitude, longitude: a.longitude, name: a.title, address: a.address }, f));
    case "image": return idOf(await call(c, "POST", path("sendMedia"), { number, mediatype: "image", mimetype: mimeOf(a.data, "image/jpeg"), caption: a.caption ?? "", media: stripDataUrl(a.data) }, f));
    case "video": return idOf(await call(c, "POST", path("sendMedia"), { number, mediatype: "video", mimetype: mimeOf(a.data, "video/mp4"), caption: a.caption ?? "", media: stripDataUrl(a.data) }, f));
    case "document": return idOf(await call(c, "POST", path("sendMedia"), { number, mediatype: "document", mimetype: mimeOf(a.data, "application/pdf"), caption: a.caption ?? "", fileName: a.fileName, media: stripDataUrl(a.data) }, f));
  }
}
