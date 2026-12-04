// Qual "servidor de WhatsApp" atende cada barbearia.
//  - evolution: o servidor da própria Barbermark (Evolution API numa VPS). O dono só lê o QR code.
//  - zapi: instância da Z-API com os dados que o dono colou (opção de reserva).
// O resto do sistema (fila, lembretes, chat, código de login) usa só estas funções.
import type { whatsappConnections } from "../../db/schema";
import * as evo from "./evolution";
import * as zapi from "./zapi";
import type { OutgoingAttachment, SendResult } from "./zapi";

export type ConnRow = typeof whatsappConnections.$inferSelect;
export type WaStatus = { connected: boolean; phone?: string | null; error?: string };
export type WaQr = { image: string | null; needsPasskey?: boolean };

const z = (row: ConnRow) => ({ instanceId: row.instanceId, token: row.token, clientToken: row.clientToken });

export async function waStatus(row: ConnRow): Promise<WaStatus> {
  if (row.provider === "evolution") return evo.status(evo.config(), row.instanceId);
  const s = await zapi.status(z(row));
  return { connected: s.connected, error: s.error };
}

export async function waQr(row: ConnRow): Promise<WaQr> {
  if (row.provider === "evolution") return { image: (await evo.connect(evo.config(), row.instanceId)).qr };
  return zapi.qrCode(z(row));
}

export async function waPairCode(row: ConnRow, phone: string): Promise<string | null> {
  if (row.provider === "evolution") return (await evo.connect(evo.config(), row.instanceId, phone)).pairingCode;
  return zapi.phoneCode(z(row), phone);
}

export async function waSendText(row: ConnRow, phone: string, text: string): Promise<SendResult> {
  if (row.provider === "evolution") return evo.sendText(evo.config(), row.instanceId, phone, text);
  return zapi.sendText(z(row), phone, text);
}

export async function waSendAttachment(row: ConnRow, phone: string, a: OutgoingAttachment): Promise<SendResult> {
  if (row.provider === "evolution") return evo.sendAttachment(evo.config(), row.instanceId, phone, a);
  return zapi.sendAttachment(z(row), phone, a);
}

export async function waDisconnect(row: ConnRow) {
  if (row.provider === "evolution") await evo.logout(evo.config(), row.instanceId);
  else await zapi.disconnect(z(row));
}

/** Nome do serviço para as mensagens de erro do painel. */
export const providerName = (row: Pick<ConnRow, "provider">) => row.provider === "evolution" ? "servidor de WhatsApp" : "Z-API";
