const { chromium } = require('playwright');
const fs = require('fs'); const http = require('http');
const mock = fs.readFileSync('crmtest.cjs','utf8').match(/const mock = `([\s\S]*?)`;/)[1];
const html = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">' + fs.readFileSync('barbermark-crm.html', 'utf8');
const log = (...a) => console.log('•', ...a);
const toast = async (p) => { await p.waitForFunction(() => { const t = document.querySelector('.pn-toast'); return t && t.dataset.seen !== '1'; }, null, { timeout: 25000 }); return p.evaluate(() => { const t = document.querySelector('.pn-toast'); t.dataset.seen = '1'; return t.innerText.trim(); }); };
const nav = (p, name) => p.locator('.pn-side nav button', { hasText: name }).first().click();
const kit = async (p, name) => { await p.locator('.tk-fab').click(); await p.locator('.tk-panel button', { hasText: name }).first().click(); await p.waitForTimeout(900); };
const navs = (p) => p.locator('.pn-side nav button .long').allInnerTexts();
(async () => {
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); }); await new Promise((ok) => srv.listen(4796, 'localhost', ok));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); await ctx.addInitScript(mock);
  const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto('http://localhost:4796/', { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
  log('abre em:', await p.locator('h1').first().innerText());
  await p.screenshot({ path: 'y1-entrar.png' });
  await p.getByText('Criar conta da barbearia').click(); await p.waitForTimeout(500);
  await p.fill('input[name=nome]', 'Caio Silva'); await p.fill('input[name=barbearia]', 'Barbearia do Caio');
  await p.fill('input[name=email]', 'caio@exemplo.com'); await p.fill('input[name=senha]', 'barba2026');
  await p.getByRole('button', { name: /Criar conta/ }).click(); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: 'Carregar exemplo completo' }).click(); log('exemplo:', await toast(p));
  log('dono vê:', (await navs(p)).join(', '));
  await nav(p, 'Serviços e equipe'); await p.waitForTimeout(500);
  await p.getByRole('button', { name: 'Cadastrar e-mail para dar acesso' }).first().click();
  await p.fill('#pe-email', 'rafa@exemplo.com'); await p.getByRole('button', { name: 'Salvar' }).click(); log('email:', await toast(p));
  await p.getByRole('button', { name: 'Gerar link de acesso' }).first().click(); await p.waitForTimeout(700);
  log('depois de gerar:', await p.locator('.pn-access-row').first().innerText());
  await p.screenshot({ path: 'y2-equipe.png' });
  // recepção
  await p.fill('#mb-name', 'Júlia Recepção'); await p.fill('#mb-email', 'julia@exemplo.com'); await p.getByRole('button', { name: 'Dar acesso à recepção' }).click(); log('recepção:', await toast(p));
  await p.locator('.pn-access-row', { hasText: 'sem acesso' }).last().getByRole('button', { name: 'Gerar link de acesso' }).click(); await p.waitForTimeout(600);
  // barbeiro aceita
  await kit(p, 'Abrir convite de'); log('convite:', await p.locator('h1').innerText());
  await p.screenshot({ path: 'y3-convite.png' });
  await p.fill('input[name=senha]', 'tesoura9'); await p.getByRole('button', { name: 'Aceitar convite e entrar' }).click(); await p.waitForTimeout(1500);
  log('1º convite (recepção) vê:', (await navs(p)).join(', '), '| ver como?', await p.locator('.pn-viewas').count());
  await p.screenshot({ path: 'y4-barbeiro.png' });
  // recepção aceita
  await kit(p, 'Abrir convite de'); await p.fill('input[name=senha]', 'balcao123'); await p.getByRole('button', { name: 'Aceitar convite e entrar' }).click(); await p.waitForTimeout(1500);
  log('2º convite (barbeiro) vê:', (await navs(p)).join(', '));
  // cliente
  await kit(p, 'App do cliente'); log('app cliente:', await p.locator('h1').innerText());
  await p.fill('input[name=telefone]', '(21) 93456-7812'); await p.getByRole('button', { name: /Receber código/ }).click(); await p.waitForTimeout(700);
  const code = (await p.locator('.au-ok b').innerText()).trim();
  await p.fill('input[name=codigo]', '000000'); await p.fill('input[name=nome]', 'Pedro Novo'); await p.getByRole('button', { name: 'Entrar', exact: true }).click(); await p.waitForTimeout(500);
  log('código errado:', await p.locator('.au-error').innerText());
  await p.fill('input[name=codigo]', code); await p.getByRole('button', { name: 'Entrar', exact: true }).click(); await p.waitForTimeout(1800);
  log('cliente:', (await p.locator('main, .cl').first().innerText()).slice(0, 120).replace(/\n/g, ' | '));
  await p.screenshot({ path: 'y5-cliente.png' });
  // sair e entrar como dono
  await p.getByRole('button', { name: 'Sair' }).first().click(); await p.waitForTimeout(800);
  log('após sair:', await p.locator('h1').first().innerText());
  await p.fill('input[name=email]', 'caio@exemplo.com'); await p.fill('input[name=senha]', 'errada11'); await p.getByRole('button', { name: 'Entrar', exact: true }).click(); await p.waitForTimeout(500);
  log('senha errada:', await p.locator('.au-error').innerText());
  await p.fill('input[name=senha]', 'barba2026'); await p.getByRole('button', { name: 'Entrar', exact: true }).click(); await p.waitForTimeout(1500);
  await nav(p, 'Serviços e equipe'); await p.waitForTimeout(600);
  log('badges:', (await p.locator('.pn-access').allInnerTexts()).join(', '));
  await p.locator('.tk-fab').click(); await p.waitForTimeout(400); await p.screenshot({ path: 'y6-kit.png' });
  await p.locator('.tk-panel button', { hasText: 'Barbeiro · Caio' }).click(); await p.waitForTimeout(1500);
  await p.screenshot({ path: 'y7-barbeiro.png', fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(500);
  await p.screenshot({ path: 'y8-barbeiro-m.png' });
  await kit(p, 'Tela de login'); await p.getByText('Esqueci minha senha').click(); await p.screenshot({ path: 'y9-login-m.png' });
  log('erros:', errors);
  await b.close(); srv.close();
})().catch(e => { console.error(e.message); process.exit(1); });
