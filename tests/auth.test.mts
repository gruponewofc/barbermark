import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, passwordProblem, randomToken, sha256, sixDigits, slugify, verifyPassword } from "../lib/auth/crypto.ts";
import { readCookie } from "../lib/auth/session.ts";

test("senha: hash confere só com a senha certa e nunca guarda o texto", async () => {
  const stored = await hashPassword("corte2026", 1000);
  assert.ok(!stored.includes("corte2026"));
  assert.equal(await verifyPassword("corte2026", stored), true);
  assert.equal(await verifyPassword("corte2027", stored), false);
  assert.notEqual(stored, await hashPassword("corte2026", 1000)); // sal diferente
  assert.equal(await verifyPassword("x", "lixo"), false);
});

test("senha: regras simples", () => {
  assert.ok(passwordProblem("curta1"));
  assert.ok(passwordProblem("somenteletras"));
  assert.ok(passwordProblem("12345678"));
  assert.equal(passwordProblem("barba2026"), null);
});

test("tokens e códigos", async () => {
  assert.match(randomToken(), /^[a-f0-9]{64}$/);
  assert.notEqual(randomToken(), randomToken());
  assert.match(sixDigits(), /^\d{6}$/);
  assert.equal((await sha256("a")).length, 64);
});

test("slug da barbearia", () => {
  assert.equal(slugify("Barbearia do Caio"), "barbearia-do-caio");
  assert.equal(slugify("  Navalha & Cia — São João! "), "navalha-cia-sao-joao");
});

test("cookie de sessão", () => {
  const req = new Request("https://x.dev", { headers: { cookie: "a=1; bm_sessao=abc123; b=2" } });
  assert.equal(readCookie(req, "bm_sessao"), "abc123");
  assert.equal(readCookie(new Request("https://x.dev"), "bm_sessao"), null);
});

test("segredos: comparação sem atalho", async () => {
  const { sameSecret } = await import("../lib/auth/limit.ts");
  assert.equal(sameSecret("Bearer abc123", "Bearer abc123"), true);
  assert.equal(sameSecret("Bearer abc124", "Bearer abc123"), false);
  assert.equal(sameSecret("Bearer abc", "Bearer abc123"), false);
  assert.equal(sameSecret("", "x"), false);
});
