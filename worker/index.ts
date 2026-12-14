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

// Rotas chamadas por outros servidores (com segredo próprio): ficam fora da trava de "outro site".
const SERVER_TO_SERVER = ["/api/whatsapp/webhook", "/api/pagamentos/asaas", "/api/crm/run"];

/** Bloqueia ações (POST, PUT, DELETE) disparadas de outro site usando o login de quem está no Barbermark. */
function crossSite(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return null;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/") || SERVER_TO_SERVER.some((p) => url.pathname.startsWith(p))) return null;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin && origin !== url.origin) || site === "cross-site") {
    return Response.json({ error: "Pedido de outro site recusado." }, { status: 403 });
  }
  return null;
}

// O que o navegador pode carregar e fazer nas páginas do Barbermark.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

function secure(response: Response): Response {
  const res = new Response(response.body, response);
  const h = res.headers;
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!h.has("Content-Security-Policy")) h.set("Content-Security-Policy", CSP);
  return res;
}

const worker = {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const early = splitHosts(request, env) ?? crossSite(request);
    if (early) return secure(early);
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
    const isApi = new URL(request.url).pathname.startsWith("/api/");
    return Promise.resolve(runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx))).then((r) => {
      const out = secure(r);
      if (isApi && !r.headers.has("Cache-Control")) out.headers.set("Cache-Control", "no-store");
      return out;
    });
  },
};

export default worker;
