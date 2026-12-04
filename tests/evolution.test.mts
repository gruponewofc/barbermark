// Servidor de WhatsApp da Barbermark (Evolution API): webhook e chamadas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEvolution } from "../lib/whatsapp/inbound.ts";
import { config, connect, createInstance, enabled, sendAttachment, sendText, status, toNumber } from "../lib/whatsapp/evolution.ts";

const up = (key: object, message: object, extra: object = {}) => ({
  event: "messages.upsert", instance: "bm-1",
  data: { key: { remoteJid: "5511988887777@s.whatsapp.net", fromMe: false, id: "ABC", ...key }, pushName: "João", message, messageTimestamp: 1764800000, ...extra },
});

test("evolution: lê texto, legenda, mídia em base64 e localização", () => {
  const t = parseEvolution(up({}, { conversation: "Sim" }));
  assert.equal(t?.kind, "message");
  if (t?.kind !== "message") return;
  assert.deepEqual([t.msg.phone, t.msg.text, t.msg.name, t.msg.messageId], ["5511988887777", "Sim", "João", "ABC"]);
  assert.equal(t.msg.at, new Date(1764800000 * 1000).toISOString());

  const ext = parseEvolution(up({}, { extendedTextMessage: { text: "tem horário?" } }));
  assert.equal(ext?.kind === "message" && ext.msg.text, "tem horário?");

  const img = parseEvolution(up({}, { imageMessage: { caption: "esse corte", mimetype: "image/jpeg" }, base64: "AAAA" }));
  assert.ok(img?.kind === "message");
  if (img?.kind === "message") {
    assert.equal(img.msg.text, "esse corte");
    assert.deepEqual(img.msg.attachment, { type: "image", url: "data:image/jpeg;base64,AAAA", mime: "image/jpeg" });
  }
  const audio = parseEvolution(up({}, { audioMessage: { mimetype: "audio/ogg; codecs=opus" }, base64: "BBBB" }));
  assert.ok(audio?.kind === "message" && audio.msg.attachment?.type === "audio" && audio.msg.attachment.url === "data:audio/ogg;base64,BBBB");

  const doc = parseEvolution(up({}, { documentWithCaptionMessage: { message: { documentMessage: { fileName: "rg.pdf", mimetype: "application/pdf", caption: "doc" } } }, base64: "CCCC" }));
  assert.ok(doc?.kind === "message" && doc.msg.attachment?.type === "document" && doc.msg.attachment.name === "rg.pdf" && doc.msg.text === "doc");

  const noB64 = parseEvolution(up({}, { audioMessage: { mimetype: "audio/ogg" } }));
  assert.ok(noB64?.kind === "message" && noB64.msg.attachment === null && noB64.msg.text === "🎤 Áudio");

  const loc = parseEvolution(up({}, { locationMessage: { degreesLatitude: -23.5, degreesLongitude: -46.6, address: "Av. Paulista" } }));
  assert.deepEqual(loc?.kind === "message" && loc.msg.attachment, { type: "location", label: "Av. Paulista", lat: -23.5, lng: -46.6 });
});

test("evolution: ignora grupo, status, mensagem nossa e eventos sem interesse; usa o número real do @lid", () => {
  assert.equal(parseEvolution(up({ fromMe: true }, { conversation: "oi" })), null);
  assert.equal(parseEvolution(up({ remoteJid: "1203630@g.us" }, { conversation: "oi" })), null);
  assert.equal(parseEvolution(up({ remoteJid: "status@broadcast" }, { conversation: "oi" })), null);
  assert.equal(parseEvolution({ event: "presence.update", data: {} }), null);
  assert.equal(parseEvolution(null), null);
  const lid = parseEvolution(up({ remoteJid: "123456789@lid", remoteJidAlt: "5521977776666@s.whatsapp.net" }, { conversation: "oi" }));
  assert.equal(lid?.kind === "message" && lid.msg.phone, "5521977776666");
  assert.equal(parseEvolution(up({ remoteJid: "123456789@lid" }, { conversation: "oi" })), null);
});

test("evolution: conexão aberta/fechada vem com o número", () => {
  assert.deepEqual(parseEvolution({ event: "connection.update", data: { state: "open", wuid: "5511988887777:12@s.whatsapp.net" } }), { kind: "connection", state: "open", phone: "5511988887777" });
  assert.deepEqual(parseEvolution({ event: "CONNECTION_UPDATE", data: { state: "close" } }), { kind: "connection", state: "close", phone: null });
});

test("evolution: config vem do ambiente e as chamadas usam a apikey", async () => {
  (globalThis as { __testEnv?: object }).__testEnv = {};
  assert.equal(enabled(), false);
  (globalThis as { __testEnv?: object }).__testEnv = { EVOLUTION_URL: "https://wa.exemplo.com/", EVOLUTION_API_KEY: "k" };
  const c = config();
  assert.equal(c.url, "https://wa.exemplo.com");
  assert.equal(toNumber("(11) 98888-7777"), "5511988887777");
  assert.equal(toNumber("5511988887777"), "5511988887777");

  const calls: { url: string; method: string; body: Record<string, unknown> | null; key: string | null }[] = [];
  const reply = (r: unknown, st = 200) => async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, key: new Headers(init?.headers).get("apikey") });
    return new Response(JSON.stringify(r), { status: st });
  };
  await createInstance(c, "bm-1", "https://app/api/whatsapp/webhook?s=x", reply({ hash: "h" }) as typeof fetch);
  assert.equal(calls[0].url, "https://wa.exemplo.com/instance/create");
  assert.equal(calls[0].key, "k");
  assert.deepEqual((calls[0].body as { webhook: { events: string[]; base64: boolean } }).webhook.events, ["MESSAGES_UPSERT", "CONNECTION_UPDATE"]);

  const q = await connect(c, "bm-1", undefined, reply({ base64: "data:image/png;base64,QR", pairingCode: null, count: 1 }) as typeof fetch);
  assert.equal(q.qr, "data:image/png;base64,QR");
  const p = await connect(c, "bm-1", "11988887777", reply({ pairingCode: "WZYEH1YY" }) as typeof fetch);
  assert.equal(p.pairingCode, "WZYEH1YY");
  assert.ok(calls.at(-1)!.url.endsWith("/instance/connect/bm-1?number=5511988887777"));

  assert.deepEqual(await status(c, "bm-1", reply({ instance: { state: "close" } }) as typeof fetch), { connected: false });

  const sent = await sendText(c, "bm-1", "11988887777", "Oi", reply({ key: { id: "MSG1" } }) as typeof fetch);
  assert.equal(sent.messageId, "MSG1");
  assert.deepEqual(calls.at(-1)!.body, { number: "5511988887777", text: "Oi" });

  await sendAttachment(c, "bm-1", "11988887777", { type: "image", data: "data:image/png;base64,IMG", caption: "Seu corte" }, reply({ key: { id: "M2" } }) as typeof fetch);
  assert.ok(calls.at(-1)!.url.endsWith("/message/sendMedia/bm-1"));
  assert.deepEqual(calls.at(-1)!.body, { number: "5511988887777", mediatype: "image", mimetype: "image/png", caption: "Seu corte", media: "IMG" });
  await sendAttachment(c, "bm-1", "11988887777", { type: "audio", data: "data:audio/ogg;base64,AUD" }, reply({ key: { id: "M3" } }) as typeof fetch);
  assert.ok(calls.at(-1)!.url.endsWith("/message/sendWhatsAppAudio/bm-1"));

  await assert.rejects(sendText(c, "bm-1", "11", "x", reply({ response: { message: ["algo estranho"] } }, 400) as typeof fetch), /recusou: algo estranho/);
  await assert.rejects(sendText(c, "bm-1", "11", "x", reply({ response: { message: [{ jid: "5511@s.whatsapp.net", exists: false, number: "5511" }] } }, 400) as typeof fetch), /não tem WhatsApp/);
  await assert.rejects(sendText(c, "bm-1", "11", "x", reply({ response: { message: ["Connection Closed"] } }, 500) as typeof fetch), /desconectado. Conecte de novo/);
});
