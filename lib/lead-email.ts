import { revenues } from "./lead-fields";

const accessKey = '9a17a0f5-89ab-4acd-8cc8-7db646b81ddf';

const attempts = 3;

// Tenta de novo quando há falha de rede ou de resposta, esperando um pouco mais a cada vez.
export async function sendLeadEmail(fields: Record<string, FormDataEntryValue>, id: string) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await sendOnce(fields, id);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  throw lastError;
}

async function sendOnce(fields: Record<string, FormDataEntryValue>, id: string) {
  const response = await fetch("https://api.web3forms.com/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      access_key: accessKey,
      subject: "Novo contato pelo site — Barbermark",
      from_name: "Barbermark",
      name: String(fields.name).trim(),
      email: String(fields.email).trim(),
      WhatsApp: String(fields.phone).trim(),
      Instagram: "@" + String(fields.instagram).trim().replace(/^@/, ""),
      "Faturamento mensal": revenues.find((entry) => entry.value === fields.revenue)?.label,
      "Barbearia aberta": fields.open === "sim" ? "Sim" : "Não",
      "CNPJ ou MEI": fields.registration === "sim" ? "Sim" : "Não",
      "Protocolo": id,
    }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || typeof result !== "object" || !("success" in result) ||
      (result.success !== true && result.success !== "true")) {
    throw new Error("Envio por e-mail não confirmado");
  }
}
