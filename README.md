# Sistema Espaço Moments

Sistema interno para orçamentos, recebimentos e operação dos eventos do Espaço Moments. Esta base reúne o frontend React e a API TypeScript em um Cloudflare Worker.

## Desenvolvimento

Use Node.js 22.19 ou uma versão LTS mais recente.

```sh
npm ci
npm run dev
npm run check
npm run build
```

Abra a URL mostrada pelo Vite. A rota `/api/health` verifica se a API está respondendo. O build reúne a interface e o Worker para implantação no Cloudflare.

## Git

Use mensagens curtas em português no formato `tipo: descrição`. Cada commit deve reunir uma alteração coerente.

- `feat: gerar proposta em PDF` para uma funcionalidade.
- `fix: corrigir arredondamento das parcelas` para uma correção.
- `docs: registrar critérios de migração` para documentação.
- `chore: configurar o Worker de teste` para infraestrutura e manutenção.

O repositório público contém código, documentação e exemplos fictícios. A planilha, as propostas reais e os identificadores operacionais ficam fora do Git. Configure as credenciais no ambiente local e nos Secrets do Worker.

## Cloudflare

Conecte o repositório ao Cloudflare Workers Builds. Use o projeto `espaco-moments-sistema-teste` e o script `npm run deploy` para o primeiro deploy. O nome do Worker deve corresponder ao nome em `cloudflare.config.ts`.

A configuração vincula o D1 `espaco-moments-sistema-teste` ao Worker. Abra a interface e chame `/api/health` para verificar a API e a conexão com o banco. O Vite usa um D1 simulado durante o desenvolvimento local. Os recursos do Google entram com o fluxo de sincronização, primeiro em ambiente de teste.
