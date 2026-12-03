// Integração com o WhatsApp (Z-API): leitura do webhook, respostas e envio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { localPhone, parseZapiReceived, replyIntent, samePhone } from "../lib/whatsapp/inbound.ts";
import { qrCode, sendAttachment, sendText, toZapiPhone } from "../lib/whatsapp/zapi.ts";

const base = { type: "ReceivedCallback", instanceId: "X", messageId: "M1", phone: "5511988887777", fromMe: false, isGroup: false, momment: 1632228638000, senderName: "João" };

test("lê texto, imagem, áudio, documento e localização; ignora grupo e mensagem nossa", () => {
  assert.equal(parseZapiReceived({ ...base, text: { message: "Sim" } })!.text, "Sim");
  const img = parseZapiReceived({ ...base, image: { imageUrl: "https://x/i.jpg", caption: "esse corte", mimeType: "image/jpeg" } })!;
  assert.equal(img.attachment!.type, "image"); assert.equal(img.text, "esse corte");
  assert.equal(parseZapiReceived({ ...base, audio: { audioUrl: "https://x/a.ogg", mimeType: "audio/ogg" } })!.attachment!.type, "audio");
  assert.equal((parseZapiReceived({ ...base, document: { documentUrl: "https://x/d.pdf", fileName: "d.pdf" } })!.attachment as { name?: string }).name, "d.pdf");
  assert.equal(parseZapiReceived({ ...base, location: { latitude: -23.5, longitude: -46.6, address: "Av. Paulista" } })!.attachment!.type, "location");
  assert.equal(parseZapiReceived({ ...base, isGroup: true, text: { message: "oi" } }), null);
  assert.equal(parseZapiReceived({ ...base, fromMe: true, text: { message: "oi" } }), null);
  assert.equal(parseZapiReceived({ ...base, type: "MessageStatusCallback" }), null);
});

test("acha o cliente pelo número, com ou sem 55 e com ou sem o 9", () => {
  assert.ok(samePhone("5511988887777", "11988887777"));
  assert.ok(samePhone("551188887777", "11988887777"));
  assert.ok(!samePhone("5511988887776", "11988887777"));
  assert.equal(localPhone("5511988887777"), "11988887777");
  assert.equal(toZapiPhone("(11) 98888-7777"), "5511988887777");
});

test("entende a resposta do cliente", () => {
  for (const s of ["Sim", "sim!", "Confirmo", "ok", "Beleza, tô indo", "👍"]) assert.equal(replyIntent(s), "confirmar", s);
  for (const s of ["Não", "nao vou poder", "Cancelar", "desmarca pfv"]) assert.equal(replyIntent(s), "cancelar", s);
  for (const s of ["PARAR", "sair", "não quero mais receber"]) assert.equal(replyIntent(s), "parar", s);
  assert.equal(replyIntent("Tem horário sábado de manhã?"), null);
});

test("envio: rota, header Client-Token e corpo certos", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ zaapId: "z", messageId: "m9", id: "m9" }), { status: 200 }); }) as unknown as typeof fetch;
  const c = { instanceId: "INST", token: "TOK", clientToken: "CT" };
  assert.deepEqual(await sendText(c, "11988887777", "Oi", fake), { messageId: "m9" });
  assert.equal(calls[0].url, "https://api.z-api.io/instances/INST/token/TOK/send-text");
  assert.equal((calls[0].init.headers as Record<string, string>)["Client-Token"], "CT");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { phone: "5511988887777", message: "Oi" });
  await sendAttachment(c, "11988887777", { type: "document", data: "data:application/pdf;base64,AA", fileName: "orc.pdf", extension: "pdf" }, fake);
  assert.match(calls[1].url, /send-document\/pdf$/);
  await sendAttachment(c, "11988887777", { type: "location", title: "Barbearia", address: "Rua A", latitude: -23.5, longitude: -46.6 }, fake);
  assert.equal(JSON.parse(String(calls[2].init.body)).latitude, "-23.5");
});

test("QR code: imagem base64 ou pedido de chave de acesso", async () => {
  const c = { instanceId: "I", token: "T", clientToken: "C" };
  const reply = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
  assert.equal((await qrCode(c, reply({ value: "data:image/png;base64,QQ" }))).image, "data:image/png;base64,QQ");
  assert.equal((await qrCode(c, reply({ value: "QQ" }))).image, "data:image/png;base64,QQ");
  assert.equal((await qrCode(c, reply({ challenge: { rpId: "whatsapp.com" } }))).needsPasskey, true);
});
