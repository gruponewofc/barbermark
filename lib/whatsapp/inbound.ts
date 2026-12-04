// Mensagens que chegam do WhatsApp (Evolution API ou webhook "Ao receber" da Z-API).
// Funções puras: interpretam o que chegou e o que o cliente quis dizer.

export type Inbound = {
  messageId: string; phone: string; name: string; at: string;
  text: string;
  attachment:
    | { type: "image" | "audio" | "video" | "document"; url: string; mime: string; name?: string }
    | { type: "location"; label: string; lat?: number; lng?: number }
    | null;
};

type ZapiReceived = {
  type?: string; fromMe?: boolean; isGroup?: boolean; isNewsletter?: boolean; isStatusReply?: boolean; broadcast?: boolean;
  messageId?: string; phone?: string; senderName?: string; chatName?: string; momment?: number;
  text?: { message?: string };
  image?: { imageUrl?: string; caption?: string; mimeType?: string };
  audio?: { audioUrl?: string; mimeType?: string };
  video?: { videoUrl?: string; caption?: string; mimeType?: string };
  document?: { documentUrl?: string; fileName?: string; title?: string; mimeType?: string; caption?: string };
  location?: { latitude?: number; longitude?: number; address?: string; name?: string };
};

/** Lê o webhook da Z-API. Ignora o que não é conversa com cliente (grupos, canais, mensagens nossas). */
export function parseZapiReceived(body: unknown): Inbound | null {
  const m = (body ?? {}) as ZapiReceived;
  if (m.type && m.type !== "ReceivedCallback") return null;
  if (m.fromMe || m.isGroup || m.isNewsletter || m.broadcast || !m.phone || !m.messageId) return null;
  const phone = m.phone.replace(/\D/g, "");
  if (phone.length < 10) return null;
  const at = new Date(typeof m.momment === "number" ? m.momment : Date.now()).toISOString();
  let text = m.text?.message ?? "";
  let attachment: Inbound["attachment"] = null;
  if (m.image?.imageUrl) { attachment = { type: "image", url: m.image.imageUrl, mime: m.image.mimeType ?? "image/jpeg" }; text = m.image.caption ?? text; }
  else if (m.audio?.audioUrl) attachment = { type: "audio", url: m.audio.audioUrl, mime: m.audio.mimeType ?? "audio/ogg" };
  else if (m.video?.videoUrl) { attachment = { type: "video", url: m.video.videoUrl, mime: m.video.mimeType ?? "video/mp4" }; text = m.video.caption ?? text; }
  else if (m.document?.documentUrl) { attachment = { type: "document", url: m.document.documentUrl, mime: m.document.mimeType ?? "application/octet-stream", name: m.document.fileName ?? m.document.title }; text = m.document.caption ?? text; }
  else if (m.location && typeof m.location.latitude === "number") attachment = { type: "location", label: m.location.address || m.location.name || "Localização", lat: m.location.latitude, lng: m.location.longitude };
  if (!text && !attachment) return null;
  return { messageId: m.messageId, phone, name: (m.senderName || m.chatName || "").trim(), at, text: text.slice(0, 4000), attachment };
}

/** Mesmo número? Compara sem o 55 e tolera o 9 extra dos celulares. */
export function samePhone(a: string, b: string) {
  const norm = (p: string) => {
    let d = p.replace(/\D/g, "");
    if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
    if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
    return d;
  };
  return norm(a) === norm(b) && norm(a).length >= 10;
}

/** Telefone no formato do cadastro (DDD + número, sem 55). */
export const localPhone = (p: string) => { const d = p.replace(/\D/g, ""); return d.startsWith("55") && d.length >= 12 ? d.slice(2) : d; };

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim();

/** O que a resposta do cliente quer dizer, para confirmar/cancelar o horário ou sair das mensagens. */
export function replyIntent(text: string): "confirmar" | "cancelar" | "parar" | null {
  if (/^\s*(👍|👌|✅)+\s*$/u.test(text)) return "confirmar";
  const t = strip(text);
  if (!t || t.length > 60) return null;
  if (/^(parar|pare|sair|stop|nao quero (mais )?receber|descadastrar|remover)\b/.test(t)) return "parar";
  if (/^(nao|n|cancelar|cancela|desmarcar|desmarca|nao vou|nao vou poder|nao consigo)\b/.test(t)) return "cancelar";
  if (/^(sim|s|confirmo|confirmado|confirmar|ok|beleza|blz|pode ser|fechado|combinado|to indo|estou indo|vou sim|com certeza|claro)\b/.test(t)) return "confirmar";
  return null;
}

// ---- Evolution API (servidor de WhatsApp da Barbermark) ----

type EvoMessage = {
  conversation?: string;
  extendedTextMessage?: { text?: string };
  imageMessage?: { caption?: string; mimetype?: string };
  videoMessage?: { caption?: string; mimetype?: string };
  audioMessage?: { mimetype?: string };
  documentMessage?: { caption?: string; mimetype?: string; fileName?: string; title?: string };
  documentWithCaptionMessage?: { message?: { documentMessage?: { caption?: string; mimetype?: string; fileName?: string; title?: string } } };
  locationMessage?: { degreesLatitude?: number; degreesLongitude?: number; name?: string; address?: string };
  base64?: string;
};
type EvoWebhook = {
  event?: string; instance?: string;
  data?: {
    key?: { remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; id?: string };
    pushName?: string; message?: EvoMessage; messageTimestamp?: number | string;
    state?: string; wuid?: string;
  };
};

export type EvoEvent =
  | { kind: "message"; msg: Inbound }
  | { kind: "connection"; state: "open" | "connecting" | "close"; phone: string | null }
  | null;

const jidPhone = (jid: string) => jid.split("@")[0].split(":")[0].replace(/\D/g, "");

/** Lê o webhook do Evolution: mensagem de cliente ou mudança na conexão. */
export function parseEvolution(body: unknown): EvoEvent {
  const b = (body ?? {}) as EvoWebhook;
  const event = (b.event ?? "").toLowerCase().replace(/_/g, ".");
  const d = b.data ?? {};
  if (event === "connection.update") {
    const state = d.state === "open" || d.state === "connecting" ? d.state : "close";
    return { kind: "connection", state, phone: d.wuid ? jidPhone(d.wuid) : null };
  }
  if (event !== "messages.upsert") return null;
  const key = d.key ?? {};
  // Conta nova do WhatsApp usa "@lid" (identificador oculto); o número de verdade vem em remoteJidAlt.
  const jid = key.remoteJid?.endsWith("@lid") && key.remoteJidAlt ? key.remoteJidAlt : key.remoteJid ?? "";
  if (key.fromMe || !key.id || !jid.endsWith("@s.whatsapp.net")) return null; // grupos, status, canais e mensagens nossas
  const phone = jidPhone(jid);
  if (phone.length < 10) return null;
  const m = d.message ?? {};
  const ts = Number(d.messageTimestamp);
  const at = new Date(Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now()).toISOString();
  const data = (mime: string) => m.base64 ? `data:${mime.split(";")[0]};base64,${m.base64}` : null;
  let text = m.conversation ?? m.extendedTextMessage?.text ?? "";
  let attachment: Inbound["attachment"] = null;
  const doc = m.documentMessage ?? m.documentWithCaptionMessage?.message?.documentMessage;
  const media = (type: "image" | "audio" | "video" | "document", mime: string, label: string, name?: string) => {
    const url = data(mime);
    if (url) attachment = { type, url, mime: mime.split(";")[0], ...(name ? { name } : {}) };
    else if (!text) text = label; // sem o arquivo (servidor sem base64), fica só o aviso
  };
  if (m.imageMessage) { text = m.imageMessage.caption ?? text; media("image", m.imageMessage.mimetype ?? "image/jpeg", "📷 Foto"); }
  else if (m.audioMessage) media("audio", m.audioMessage.mimetype ?? "audio/ogg", "🎤 Áudio");
  else if (m.videoMessage) { text = m.videoMessage.caption ?? text; media("video", m.videoMessage.mimetype ?? "video/mp4", "🎬 Vídeo"); }
  else if (doc) { text = doc.caption ?? text; media("document", doc.mimetype ?? "application/octet-stream", "📎 Arquivo", doc.fileName ?? doc.title); }
  else if (m.locationMessage && typeof m.locationMessage.degreesLatitude === "number") {
    attachment = { type: "location", label: m.locationMessage.address || m.locationMessage.name || "Localização", lat: m.locationMessage.degreesLatitude, lng: m.locationMessage.degreesLongitude };
  }
  if (!text && !attachment) return null;
  return { kind: "message", msg: { messageId: key.id, phone, name: (d.pushName ?? "").trim(), at, text: text.slice(0, 4000), attachment } };
}
