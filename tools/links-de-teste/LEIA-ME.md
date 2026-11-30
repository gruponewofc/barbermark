# Links de teste (páginas do Claude)

Versões de teste do site e do painel do CRM, publicadas como páginas do Claude
enquanto o sistema não está hospedado. Usam o mesmo código de `app/` e `lib/`.
Sem servidor próprio, os dados ficam no banco de cada página.

- `site/`: site de vendas. O formulário grava as respostas e só o dono vê a lista.
- `crm/`: painel do CRM. As ações de `/api/painel` rodam no navegador com o mesmo
  motor de regras (`lib/crm/engine.ts`).

Gerar o HTML (a partir de uma pasta temporária `S` com `preview/` ou `crm/` copiados):

    python3 build.py "$S"
