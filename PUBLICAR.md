# Colocar o Barbermark no ar

## Os dois endereços

| Endereço | Quem usa | O que abre |
|---|---|---|
| `admin.SEUDOMINIO.com.br` | só o fundador | Painel Barbermark: cria barbearias, senhas, bloqueia, entra como suporte |
| `app.SEUDOMINIO.com.br` | barbearias e clientes | login da equipe (`/entrar`), painel da barbearia (`/painel`), app do cliente (`/b/<barbearia>`) |
| `wa.SEUDOMINIO.com.br` | ninguém abre (é a VPS) | servidor de WhatsApp (Evolution API) |

No endereço das barbearias, `/admin` não existe (404). No do fundador, a página inicial já abre o Painel Barbermark.

## Configurações do Worker (Cloudflare)

| Nome | Tipo | Valor |
|---|---|---|
| `ADMIN_EMAILS` | segredo | e-mail(s) do fundador, separados por vírgula |
| `ADMIN_SETUP_CODE` | segredo | `openssl rand -hex 16`: o fundador digita no **Primeiro acesso**. Depois de criar a conta, pode apagar |
| `ADMIN_HOST` | variável | `admin.SEUDOMINIO.com.br` |
| `APP_URL` | variável | `https://app.SEUDOMINIO.com.br` (links mandados aos donos) |
| `EVOLUTION_URL` | variável | `https://wa.SEUDOMINIO.com.br` |
| `EVOLUTION_API_KEY` | segredo | a mesma chave do `.env` da VPS |
| `CRM_CRON_TOKEN` | segredo | `openssl rand -hex 32` (lembretes e automações automáticos) |

## Passos

1. Cloudflare: criar o banco D1 e o bucket R2, aplicar as migrations `drizzle/0000` a `0014`, publicar o Worker e ligar os domínios `admin.` e `app.` a ele.
2. VPS: seguir `infra/whatsapp/LEIA-ME.md` (Evolution + HTTPS em `wa.`).
3. Agendador: na VPS, `crontab -e` e adicionar (a cada 5 minutos roda lembretes, retorno, aniversário, cobranças):

   ```
   */5 * * * * curl -fsS -X POST -H "Authorization: Bearer SEU_CRM_CRON_TOKEN" https://app.SEUDOMINIO.com.br/api/crm/run > /dev/null
   ```

4. Abrir `https://admin.SEUDOMINIO.com.br` → **Primeiro acesso** com o e-mail do fundador e o `ADMIN_SETUP_CODE` (senha de 12+ caracteres) → criar a primeira barbearia.
5. Cloudflare → o domínio → **Security**: ligar *Bot Fight Mode* e *Always Use HTTPS*.

## Segurança já embutida

- Login só por cookie de sessão (HttpOnly, Secure, SameSite=Lax); senhas com PBKDF2; sessões apagadas ao trocar a senha.
- Limite de tentativas: 8 senhas erradas por e-mail / 30 por IP em 15 min; códigos do app do cliente por IP e por barbearia; formulário do site; convites.
- Primeiro acesso do fundador só com o código de instalação.
- Ações vindas de outros sites são recusadas; cabeçalhos HSTS, CSP, X-Frame-Options, nosniff, Referrer e Permissions-Policy em todas as páginas.
- Arquivos enviados: só foto, áudio, vídeo e PDF abrem no navegador; o resto é baixado, isolado (sandbox).
- Cada barbearia só enxerga e altera os próprios dados; códigos de outra barbearia são recusados.
