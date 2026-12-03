// Cliente da Z-API (WhatsApp por QR code). Documentação: https://developer.z-api.io
// Rotas de instância: https://api.z-api.io/instances/{id}/token/{token}/<rota>,
// sempre com o header Client-Token (token de segurança da conta Z-API).

export type ZapiCredentials = { instanceId: string; token: string; clientToken: string };
export type SendResult = { messageId: string | null };
export type OutgoingAttachment =
  | { type: "image"; data: string; caption?: string }
  | { type: "audio"; data: string }
  | { type: "video"; data: string; caption?: string }
  | { type: "document"; data: string; fileName: string; extension: string; caption?: string }
  | { type: "location"; title: string; address: string; latitude: number; longitude: number };

const API = "https://api.z-api.io";

export class ZapiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

function base(c: ZapiCredentials) {
  return `${API}/instances/${encodeURIComponent(c.instanceId)}/token/${encodeURIComponent(c.token)}`;
}

async function call<T>(c: ZapiCredentials, method: string, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`${base(c)}/${path}`, {
      method,
      headers: { "Content-Type": "application/json", "Client-Token": c.clientToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    throw new ZapiError(timeout ? "A Z-API demorou demais para responder. Tente de novo." : "Não foi possível falar com a Z-API agora. Tente de novo em instantes.", 0);
  }
  const text = await res.text();
  let data: unknown = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* resposta em texto */ }
  if (!res.ok) {
    const msg = typeof data === "object" && data && "error" in data ? String((data as { error: unknown }).error) : `HTTP ${res.status}`;
    throw new ZapiError(`Z-API recusou o pedido: ${msg}`, res.status);
  }
  return data as T;
}

/** Telefone só com números e com DDI 55 (formato exigido pela Z-API). */
export function toZapiPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("55") && digits.length >= 12 ? digits : `55${digits}`;
}

export type ZapiStatus = { connected: boolean; error?: string; smartphoneConnected?: boolean };
export const status = (c: ZapiCredentials, f?: typeof fetch) => call<ZapiStatus>(c, "GET", "status", undefined, f);

/**
 * QR code para conectar (vale 20 segundos). Alguns celulares pedem "Chave de Acesso"
 * em vez do QR: nesse caso volta `challenge` e o melhor é conectar pelo código no telefone.
 */
export async function qrCode(c: ZapiCredentials, f?: typeof fetch): Promise<{ image: string | null; needsPasskey: boolean }> {
  const data = await call<unknown>(c, "GET", "qr-code/image", undefined, f);
  if (typeof data === "string") return { image: data.startsWith("data:") ? data : `data:image/png;base64,${data}`, needsPasskey: false };
  const obj = (data ?? {}) as { value?: string; challenge?: unknown };
  if (obj.challenge) return { image: null, needsPasskey: true };
  const v = obj.value ?? null;
  return { image: v ? (v.startsWith("data:") ? v : `data:image/png;base64,${v}`) : null, needsPasskey: false };
}

/** Conexão por código: o número digita o código no WhatsApp (Aparelhos conectados > Conectar com número). */
export async function phoneCode(c: ZapiCredentials, phone: string, f?: typeof fetch): Promise<string | null> {
  const data = await call<unknown>(c, "GET", `phone-code/${toZapiPhone(phone)}`, undefined, f);
  if (typeof data === "string") return data;
  const obj = (data ?? {}) as { value?: string; code?: string };
  return obj.code ?? obj.value ?? null;
}

export const disconnect = (c: ZapiCredentials, f?: typeof fetch) => call<unknown>(c, "GET", "disconnect", undefined, f);

/** Endereço que recebe as mensagens dos clientes. */
export const setReceivedWebhook = (c: ZapiCredentials, url: string, f?: typeof fetch) => call<{ value: boolean }>(c, "PUT", "update-webhook-received", { value: url }, f);

type Sent = { messageId?: string; id?: string; zaapId?: string };
const idOf = (r: Sent) => ({ messageId: r.messageId ?? r.id ?? r.zaapId ?? null });

export async function sendText(c: ZapiCredentials, phone: string, message: string, f?: typeof fetch): Promise<SendResult> {
  return idOf(await call<Sent>(c, "POST", "send-text", { phone: toZapiPhone(phone), message }, f));
}

export async function sendAttachment(c: ZapiCredentials, phone: string, a: OutgoingAttachment, f?: typeof fetch): Promise<SendResult> {
  const to = toZapiPhone(phone);
  switch (a.type) {
    case "image": return idOf(await call<Sent>(c, "POST", "send-image", { phone: to, image: a.data, caption: a.caption ?? "" }, f));
    case "video": return idOf(await call<Sent>(c, "POST", "send-video", { phone: to, video: a.data, caption: a.caption ?? "" }, f));
    case "audio": return idOf(await call<Sent>(c, "POST", "send-audio", { phone: to, audio: a.data, waveform: true }, f));
    case "document": return idOf(await call<Sent>(c, "POST", `send-document/${encodeURIComponent(a.extension)}`, { phone: to, document: a.data, fileName: a.fileName, caption: a.caption ?? "" }, f));
    case "location": return idOf(await call<Sent>(c, "POST", "send-location", {
      phone: to, title: a.title, address: a.address, latitude: String(a.latitude), longitude: String(a.longitude),
    }, f));
  }
}

// ---------------------------------------------------------------------------
// Parceiro integrador (a partir de 10 números): cria um número por barbearia sozinho.
// Authorization: Bearer <Partner-Token>
// ---------------------------------------------------------------------------
export async function createInstance(partnerToken: string, name: string, webhooks: { received: string; disconnected?: string; connected?: string }, f: typeof fetch = fetch) {
  const res = await f(`${API}/instances/integrator/on-demand`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${partnerToken}` },
    body: JSON.stringify({ name, receivedCallbackUrl: webhooks.received, disconnectedCallbackUrl: webhooks.disconnected, connectedCallbackUrl: webhooks.connected, autoReadMessage: false }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new ZapiError(`Z-API não criou a instância (HTTP ${res.status})`, res.status);
  return res.json() as Promise<{ id: string; token: string; due: number }>;
}
