import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";

/**
 * Dois endereços separados (quando ADMIN_HOST estiver configurado, ex.: admin.barbermark.com.br):
 *  - ADMIN_HOST: o Painel Barbermark do fundador. A página inicial já abre nele.
 *  - qualquer outro endereço: só barbearias e clientes. O painel do fundador nem existe lá (404).
 */
function splitHosts(request: Request, env: Cloudflare.Env): Response | null {
  const adminHost = ((env as unknown as { ADMIN_HOST?: string }).ADMIN_HOST ?? "").trim().toLowerCase();
  if (!adminHost) return null;
  const url = new URL(request.url);
  const isAdminHost = url.hostname.toLowerCase() === adminHost;
  const adminPath = url.pathname === "/admin" || url.pathname.startsWith("/admin/") || url.pathname.startsWith("/api/admin");
  if (isAdminHost && (url.pathname === "/" || url.pathname === "/entrar")) return Response.redirect(new URL("/admin", url), 302);
  if (!isAdminHost && adminPath) return new Response("Página não encontrada.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return null;
}

const worker = {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const split = splitHosts(request, env);
    if (split) return split;
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
  },
};

export default worker;
