// Roda as automações de todas as barbearias. Feito para ser chamado a cada
// poucos minutos por um agendador externo (ex.: cron-job.org ou um Cron
// Trigger da Cloudflare), com o cabeçalho Authorization: Bearer <CRM_CRON_TOKEN>.
// Fica desligado enquanto a variável CRM_CRON_TOKEN não estiver configurada.
import { env } from "cloudflare:workers";
import { getDb } from "../../../../db";
import { runAllShops } from "../../../../lib/crm/store";
import { sameSecret } from "../../../../lib/auth/limit";

export async function POST(req: Request) {
  const token = (env as { CRM_CRON_TOKEN?: string }).CRM_CRON_TOKEN;
  if (!token || token.length < 24) return Response.json({ error: "Agendador não configurado." }, { status: 404 });
  if (!sameSecret(req.headers.get("authorization") ?? "", `Bearer ${token}`)) return Response.json({ error: "Não autorizado." }, { status: 401 });
  return Response.json(await runAllShops(getDb()));
}
