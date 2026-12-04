// Permite que os testes importem arquivos .ts do projeto sem extensão (como o Vite faz).
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  // Nos testes, "cloudflare:workers" vira um env de mentira (globalThis.__testEnv).
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript,export const env = new Proxy({}, { get: (_, k) => (globalThis.__testEnv ?? {})[k] });", shortCircuit: true };
  try { return await next(specifier, context); }
  catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" || !/^\\.{1,2}\\//.test(specifier)) throw error;
    return next(specifier + ".ts", context);
  }
}`));
