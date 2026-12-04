# Servidor de WhatsApp da Barbermark (VPS)

Um servidor só atende **todas** as barbearias. Cada barbearia vira uma "instância"
(`bm-<id da barbearia>`) e o dono conecta o próprio número lendo um QR code no painel,
igual ao WhatsApp Web. O app (Cloudflare) fala com este servidor pela API; o servidor
avisa o app pelo webhook quando chega mensagem ou quando o celular conecta/desconecta.

```
Cliente ──WhatsApp──► celular da barbearia ──(aparelho conectado)──► Evolution API (VPS)
                                                                        │  webhook
App Barbermark (Cloudflare) ◄────────────────────────────────────────────┘
App Barbermark ──API (apikey)──► Evolution API ──► WhatsApp ──► cliente
```

## O que precisa

- VPS com Ubuntu 22.04/24.04, **4 GB de RAM** (Hostinger KVM 1 serve para começar).
- Um subdomínio apontando para o IP da VPS, ex.: `wa.seudominio.com.br` (registro **A** no DNS).
- Portas 80 e 443 abertas (o Caddy pega o certificado HTTPS sozinho).

## Instalação (uma vez)

1. Entre na VPS e instale o Docker:

   ```bash
   curl -fsSL https://get.docker.com | sh
   ```

2. Copie esta pasta (`infra/whatsapp`) para a VPS, por exemplo em `/opt/barbermark-wa`.

3. Crie o `.env` a partir do exemplo e gere as senhas:

   ```bash
   cd /opt/barbermark-wa && cp .env.exemplo .env
   ```

   ```bash
   sed -i "s/^EVOLUTION_API_KEY=.*/EVOLUTION_API_KEY=$(openssl rand -hex 32)/; s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
   ```

   Depois abra o `.env` (`nano .env`) e troque `WA_DOMAIN` pelo seu subdomínio.

4. Suba:

   ```bash
   docker compose up -d
   ```

5. Teste: abrir `https://wa.seudominio.com.br` no navegador deve mostrar
   `"Welcome to the Evolution API, it is working!"`.

## Ligar no app (Cloudflare)

No Worker do Barbermark, configure:

- `EVOLUTION_URL` = `https://wa.seudominio.com.br`
- `EVOLUTION_API_KEY` = a mesma chave do `.env` (como **segredo**, nunca no código)

Pronto: em **WhatsApp** no painel, o dono vê o botão **Conectar WhatsApp**, lê o QR code
em *Aparelhos conectados* e as mensagens passam a sair pelo número da barbearia.
Sem essas variáveis, o painel continua mostrando a opção da Z-API.

## Dia a dia

- Ver se está tudo rodando: `docker compose ps`
- Ver o log: `docker compose logs -f evolution --tail 100`
- Atualizar o Evolution: troque a versão em `EVOLUTION_VERSION` no `.env` (ex.: `v2.3.8`), depois `docker compose pull && docker compose up -d`
- As sessões ficam salvas nos volumes do Docker: reiniciar a VPS **não** desconecta os números.

## Cuidados

- A chave `EVOLUTION_API_KEY` dá controle de todos os números. Guarde só no `.env` da VPS e no segredo do Cloudflare.
- WhatsApp por QR code é uma conexão não oficial (igual a Z-API e outras): mande mensagens
  para quem é cliente, sem disparo em massa para desconhecidos. O Barbermark já manda em lotes pequenos.
- Faça backup de vez em quando: `docker compose exec postgres pg_dump -U evolution evolution > backup.sql`
