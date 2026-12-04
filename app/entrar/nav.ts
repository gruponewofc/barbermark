// Navegação das telas de login. No site é a URL normal; o link de teste
// (uma página só) troca isso por rotas no "#" sem mudar as telas.
type NavHooks = { go?: (path: string) => void; path?: () => string; url?: (path: string) => string };
const hooks = (): NavHooks | undefined => (globalThis as { __bmNav?: NavHooks }).__bmNav;

export function go(path: string) {
  const h = hooks();
  if (h?.go) h.go(path); else location.href = path;
}
export const currentPath = () => hooks()?.path?.() ?? (typeof location === "undefined" ? "/" : location.pathname);
export const lastSegment = () => currentPath().split("/").filter(Boolean).pop() ?? "";
/** Endereço completo para copiar e mandar (link do app do cliente, convite). */
export const appUrl = (path: string) => hooks()?.url?.(path) ?? `${typeof location === "undefined" ? "" : location.origin}${path}`;
