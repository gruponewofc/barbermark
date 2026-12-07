import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COLOR, hexToHsl, hslToHex, luminance, normalizeHex, onColor, PRESETS, readable, themeVars } from "../lib/theme.ts";

test("tema: código da cor aceita formatos comuns e recusa lixo", () => {
  assert.equal(normalizeHex("#ABC"), "#aabbcc");
  assert.equal(normalizeHex("ff7a1a"), "#ff7a1a");
  assert.equal(normalizeHex(" #FF7A1A "), "#ff7a1a");
  assert.equal(normalizeHex("red"), null);
  assert.equal(normalizeHex("#12345"), null);
  assert.equal(normalizeHex(null), null);
});

test("tema: HSL ida e volta", () => {
  for (const c of ["#ff0000", "#4da3ff", "#a3f910", "#808080", "#123456"]) {
    const back = hslToHex(hexToHsl(c));
    const diff = [1, 3, 5].map((i) => Math.abs(parseInt(back.slice(i, i + 2), 16) - parseInt(c.slice(i, i + 2), 16)));
    assert.ok(Math.max(...diff) <= 4, `${c} → ${back}`);
  }
  assert.deepEqual(hexToHsl("#ff0000"), { h: 0, s: 100, l: 50 });
});

test("tema: cor escura demais é clareada e o texto do botão tem contraste", () => {
  assert.equal(readable("#a3f910"), "#a3f910");
  const navy = readable("#0a1a4a");
  assert.notEqual(navy, "#0a1a4a");
  assert.ok(luminance(navy) >= 0.2);
  assert.ok(hexToHsl(navy).h >= 215 && hexToHsl(navy).h <= 235, "mantém o tom");
  assert.equal(onColor("#a3f910"), "#121410");
  assert.equal(onColor("#7c3aed"), "#ffffff");
  for (const p of PRESETS) assert.ok(luminance(readable(p.color)) >= 0.2, p.name);
});

test("tema: variáveis do CSS", () => {
  assert.deepEqual(themeVars(null), {});
  assert.deepEqual(themeVars(DEFAULT_COLOR), {});
  assert.deepEqual(themeVars("#4DA3FF"), { "--green": "#4da3ff", "--on-green": "#121410" });
});
