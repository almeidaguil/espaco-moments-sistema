# Sistema Espaço Moments

Sistema interno para orçamentos, recebimentos e operação dos eventos do Espaço Moments. Esta base reúne o frontend React e a API TypeScript em um Cloudflare Worker.

## Desenvolvimento

Use Node.js 22.19 ou uma versão LTS mais recente.

```sh
npm ci
npm run dev
npm run check
npm test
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

No Workers Builds, conecte a branch `main` ao Worker `espaco-moments-sistema-teste`. O nome do Worker deve corresponder ao nome em `cloudflare.config.ts`.

- Build com validação: `npm run check && npm test && npx cf build`.
- Deploy do build: `npx cf deploy --prebuilt`.

Para um deploy direto pela CLI, use `npm run deploy`.

A configuração vincula o D1 `espaco-moments-sistema-teste` ao Worker. Abra a interface e chame `/api/health` para verificar a API e a conexão com o banco. O Vite usa um D1 simulado durante o desenvolvimento local. Os recursos do Google entram com o fluxo de sincronização, primeiro em ambiente de teste.

As migrações versionadas ficam em `migrations/`. Para aplicar no banco de teste, consulte o identificador com `npx cf d1 list` e execute `npx cf d1 migrations apply <ID_DO_D1_DE_TESTE>`. Use `--local` para rodar no ambiente simulado. Os arquivos de migração criam a estrutura das tabelas. Os valores de cada ambiente são cadastrados separadamente.

### Acesso com Google

Cadastre um cliente OAuth do tipo Aplicativo da Web no Google Cloud. O URI de redirecionamento autorizado é a origem do ambiente seguida de `/api/auth/google/callback`. O login solicita apenas `openid email`. A lista da equipe aceita contas Gmail ou Google Workspace verificadas.

Configure os Secrets do ambiente antes de testar o login:

- `AUTH_ORIGIN` com a origem HTTPS do Worker.
- `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` com as credenciais do cliente OAuth desse ambiente.
- `AUTH_ALLOWED_EMAILS` com os endereços autorizados, separados por vírgula.
- `AUTH_SESSION_SECRET` com pelo menos 32 bytes aleatórios em base64url.

O botão de login aparece quando o Worker tem a configuração completa. Os testes automatizados simulam o Google e verificam o fluxo de autorização, a lista de e-mails, a assinatura da sessão e a saída.

### Drive, Agenda e alertas

O Worker mantém uma fila no D1 e executa a reconciliação a cada dois minutos. Habilite Drive, Calendar e Gmail no projeto Google. Autorize a conta da Agenda e do Gmail com `calendar.events` (ou `calendar.app.created` para agendas criadas pelo aplicativo) e `gmail.send`. Guarde a credencial em `GOOGLE_SYNC_REFRESH_TOKEN`. Para usar um Drive de outra conta, autorize nela o mesmo cliente OAuth com `drive.file` e guarde a credencial em `GOOGLE_DRIVE_REFRESH_TOKEN`. A configuração anterior com uma única conta continua usando `GOOGLE_SYNC_REFRESH_TOKEN` para os três serviços.

Na autorização da conta proprietária, solicite acesso offline com `access_type=offline` e `prompt=consent`. Guarde o `refresh_token` da troca do código diretamente no Secret do Worker que compartilha as credenciais do cliente OAuth usado na autorização. Para um aplicativo externo com status Testing, o token desses escopos expira após sete dias. Verifique o status e os requisitos de autorização antes da virada. [Autorização de aplicativos web do Google](https://developers.google.com/identity/protocols/oauth2/web-server) · [Validade do token de renovação](https://developers.google.com/identity/protocols/oauth2#expiration)

Configure `GOOGLE_DRIVE_ROOT_ID` e `GOOGLE_DRIVE_PROPOSALS_ID` para as pastas de eventos e de propostas acessíveis à credencial do Drive. Com `drive.file`, use pastas criadas pelo próprio aplicativo ou selecionadas para ele pelo proprietário. Antes de trocar a conta de um ambiente com registros existentes, valide também o acesso do aplicativo aos arquivos e pastas legados. Configure `GOOGLE_CALENDAR_EVENTS_ID`, `GOOGLE_CALENDAR_FINANCE_ID`, `GOOGLE_CALENDAR_DESIGN_ID` e `GOOGLE_CALENDAR_DELIVERY_ID` para as quatro agendas. Use `GOOGLE_ALERT_FROM` com o endereço que autorizou o Gmail e `GOOGLE_ALERT_TO` com os e-mails da equipe, separados por vírgula. No ambiente de teste, use pastas, agendas e destinatários de teste. [Escopos do Google Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### Ensaio de migração e ambientes

Use `python scripts/migrar-legado.py <copia-v2.xlsx>` com `openpyxl` instalado. O comando ensaia a importação duas vezes em memória e compara contagens e valores. Os registros `TESTE` ficam fora da migração. A opção `--rehearse-demos` permite verificá-los em memória. Para obter SQL com os registros conferidos, use `--sql-out dados/<nome>.sql` e mantenha esse arquivo fora do Git.

O deploy padrão da branch `main` usa o Worker e o D1 de teste. O modo `prod` usa o Worker e banco `espaco-moments-sistema-prod`. `npx cf build --mode prod` somente compila. Na entrada em operação, aplique as migrações aprovadas no D1 de produção, importe os dados conferidos, configure as credenciais desse ambiente e execute `npm run deploy -- --mode prod`.
