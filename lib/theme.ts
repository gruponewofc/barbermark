// Cor da barbearia: o dono escolhe no círculo cromático (ou numa cor pronta)
// e o painel, a tela de login e o app do cliente passam a usar essa cor.
// Funções puras: valem no servidor, no navegador e no link de teste.

export const DEFAULT_COLOR = "#a3f910";

export const PRESETS: { name: string; color: string }[] = [
  { name: "Verde Barbermark", color: "#a3f910" },
  { name: "Dourado", color: "#f5b82e" },
  { name: "Laranja", color: "#ff7a1a" },
  { name: "Vermelho", color: "#ff4d4d" },
  { name: "Rosa", color: "#ff5fa2" },
  { name: "Roxo", color: "#a78bfa" },
  { name: "Azul", color: "#4da3ff" },
  { name: "Ciano", color: "#22d3ee" },
  { name: "Esmeralda", color: "#34d399" },
  { name: "Prata", color: "#d4d8dd" },
];

/** "#abc", "ABCDEF", "#AbCdEf" → "#abcdef". Inválido → null. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let h = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(h)) h = h.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(h) ? `#${h}` : null;
}

export type Hsl = { h: number; s: number; l: number };

export function hexToHsl(hex: string): Hsl {
  const n = parseInt((normalizeHex(hex) ?? DEFAULT_COLOR).slice(1), 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l: Math.round(l * 100) };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60); if (h < 0) h += 360;
  return { h, s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToHex({ h, s, l }: Hsl): string {
  const S = Math.max(0, Math.min(100, s)) / 100, L = Math.max(0, Math.min(100, l)) / 100;
  const k = (n: number) => (n + ((h % 360) + 360) % 360 / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => Math.round(255 * (L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return "#" + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** Luminância relativa (WCAG), de 0 (preto) a 1 (branco). */
export function luminance(hex: string) {
  const n = parseInt((normalizeHex(hex) ?? DEFAULT_COLOR).slice(1), 16);
  const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/**
 * O fundo do painel é escuro: cor escura demais some (texto e ícones usam a cor da barbearia).
 * Clareia até ter contraste mínimo de leitura com o fundo, mantendo o tom escolhido.
 */
export function readable(hex: string): string {
  const base = normalizeHex(hex) ?? DEFAULT_COLOR;
  if (luminance(base) >= 0.2) return base;
  const hsl = hexToHsl(base);
  for (let l = hsl.l; l <= 90; l += 2) {
    const next = hslToHex({ ...hsl, l });
    if (luminance(next) >= 0.2) return next;
  }
  return hslToHex({ ...hsl, l: 90 });
}

/** Cor do texto em cima de um botão da cor da barbearia (escuro ou branco, o que ler melhor). */
export function onColor(hex: string) {
  const L = luminance(hex);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#121410" : "#ffffff";
}

/** Variáveis CSS do tema. Sem cor (ou a padrão) → nada muda. */
export function themeVars(color: string | null | undefined): Record<string, string> {
  const c = normalizeHex(color);
  if (!c || c === DEFAULT_COLOR) return {};
  const accent = readable(c);
  return { "--green": accent, "--on-green": onColor(accent) };
}

/** Aplica o tema na página inteira (inclusive fora do painel, como avisos e menus). */
export function applyTheme(color: string | null | undefined) {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  const vars = themeVars(color);
  for (const k of ["--green", "--on-green"]) {
    if (vars[k]) root.setProperty(k, vars[k]); else root.removeProperty(k);
  }
}
