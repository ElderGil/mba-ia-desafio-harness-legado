# Balcão: domando um legado para agentes

Desafio do módulo Desenvolvimento em modo agente do MBA em Engenharia de Software com IA da Full Cycle. Este repositório é um fork de [devfullcycle/mba-ia-desafio-harness-legado](https://github.com/devfullcycle/mba-ia-desafio-harness-legado), onde está o enunciado original.

Recebi o Balcão funcionando, mas impossível de operar em modo agente: seis passos manuais em três terminais para subir, portas e CORS travados no código, seed que quebra na segunda subida, `CLAUDE.md` apontando para pastas e scripts que não existem e violações de fronteira espalhadas entre rotas, serviços, worker e front. O objetivo não foi reescrever nem criar feature — a API HTTP precisa responder exatamente como antes. O trabalho foi instalar o harness (subida isolada por worktree, gates determinísticos, hook de pre-commit e documentação verdadeira) e fazer o código respeitar as regras que ele mesmo passou a cobrar.

## Como rodar

### Pré-requisitos

- Linux ou macOS
- Docker com Compose v2
- Git
- Node.js LTS (`>= 22`)
- Nenhuma chave de IA (a triagem e a sugestão rodam em modo `fake` por padrão)

### Comandos

```bash
npm run up      # instala com npm ci (se faltar node_modules), ativa pre-commit, sobe Postgres, migra, roda seed idempotente e sobe API, worker e front
npm run gates   # roda as 12 regras (G1 a G12) sem parar na primeira falha
npm run down    # encerra API, worker, front e Postgres só desta cópia
```

A subida não pede passo manual antes nem depois. No fim, ela imprime os recursos alocados para a cópia:

```text
Balcão no ar:
  Cópia:           16a75882 (/caminho/para/copia-a)
  API:             http://localhost:4000
  Front:           http://localhost:5173
  Banco:           postgresql://balcao:balcao@localhost:5434/balcao (compose: balcao-16a75882)
  Pasta de anexos: /tmp/balcao-copies/16a75882/uploads
  Logs:            /tmp/balcao-copies/16a75882/logs
```

Rodar `npm run up` de novo sem derrubar antes funciona: reaproveita processos e portas que já estão saudáveis, roda migrations e seed de forma idempotente (sem erro nem duplicação) e deixa o `git status` limpo.

Para subir uma segunda cópia em paralelo:

```bash
git worktree add ../copia-b
cd ../copia-b
npm run up
```

A segunda cópia ganha automaticamente portas livres próprias (Postgres, API e Vite), container e volume Postgres isolados, pasta de anexos separada, `CORS_ORIGIN` ajustado para o próprio front e worker dedicado. Derrubar uma cópia com `npm run down` não derruba nem altera a outra.

Para validar o contrato HTTP contra a suíte caixa-preta já instalada pelo `npm run up`, passe a URL da API impressa pela subida (se rodar a cópia do repositório base em outra pasta, rode `npm --prefix blackbox ci` antes):

```bash
API_URL=http://localhost:4000 npm --prefix blackbox test
```

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Gates

`npm run gates` executa `scripts/gates.mjs`, roda todas as regras até o fim (não para na primeira falha) e imprime uma linha por violação no formato `<ID> <arquivo>` (com o nome do pacote na mesma linha para dependência sem uso). Sai com código `1` se qualquer regra falhar.

| ID | O que barra | Ferramenta |
|---|---|---|
| `G1` | Zero erro de tipo em `api/` (incluindo `prisma/` e `test/`) e em `web/` (incluindo `web/vite.config.ts`) | `tsc --noEmit` (`scripts/gates.mjs`, `web/tsconfig.node.json`) |
| `G2` | Zero erro e zero warning de lint em `api/` e `web/` (incluindo `web/vite.config.ts`), pegando variável/import sem uso e `any` explícito | ESLint 9 + `typescript-eslint` + `eslint-plugin-react-hooks` (`eslint.config.mjs`) |
| `G3` | Testes unitários da API (`api/src/**/*.test.ts`) rodando sem banco | Vitest com `--outputFile` temporário (`scripts/gates.mjs`) |
| `G4` | Nada em `api/src/http/` importa `@prisma/client` nem `api/src/repositories/` | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G5` | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G6` | Nada em `api/src/services/` importa `express`, `multer` ou `api/src/http/` (conta `import type`, `import()` e `require`) | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G7` | `openai` só entra em `api/src/integrations/` | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G8` | Nada em `web/` importa arquivos de `api/` (conta `import type`) | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G9` | Nenhum import circular em `api/src/` nem em `web/src/` | Detecção de SCC (Tarjan) sobre grafo AST (`scripts/check-arch.mjs`) |
| `G10` | Nenhum arquivo sem uso, export sem uso (valor ou tipo, inclusive em arquivos de entrada/testes) ou dependência sem uso em `api/` e `web/` | Knip (`knip.json` com `includeEntryExports: true`, lendo `files`, `exports`, `types`, `dependencies` e `devDependencies`) |
| `G11` | **Regra própria:** `@prisma/client` em `api/src/` só pode aparecer em `api/src/repositories/` (fora `http/`, que já é G4), e `api/src/http/` não pode importar `api/src/integrations/` diretamente | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| `G12` | **Regra própria:** nenhum endereço, porta padrão, pasta compartilhada ou segredo fixo (`localhost:4000`, `localhost:5173`, `127.0.0.1:4000`, `127.0.0.1:5173`, `/tmp/balcao`, `dev-secret`) fora de `api/src/config/` e `web/src/config/` | Analisador AST TypeScript (`scripts/check-arch.mjs`) |

### Por que G11 e G12 existem (e como disparar as duas)

- **G11:** no legado, `api/src/jobs/triage-worker.ts` criava o próprio `new PrismaClient()` fora da camada de repositórios, duplicando a conexão com o banco; e `api/src/http/routes/tickets.ts` chamava a IA direto da rota. Sem a G11, bastaria trocar `import OpenAI` por `import { suggestReply } from '../../integrations/ai-client'` na rota para passar na G7 continuando a pular a camada de serviço.
- **G12:** a G5 barra `process.env` e `import.meta.env`, mas não barra fallbacks fixos colados no código — exatamente o que travava duas worktrees no legado (`app.ts` com CORS fixo em `http://localhost:5173`, `attachment-service.ts` com `/tmp/balcao/uploads`, `auth.ts` com `dev-secret` e três arquivos do front com `http://localhost:4000`).

Os exemplos de violação ficam versionados fora de `api/src/` e `web/src/` em `docs/violacoes-proprias/` (extensão `.modelo`, para não sujar a linha de base):

```bash
# G11: PrismaClient direto em api/src/services/
cp docs/violacoes-proprias/G11-prisma-no-servico.ts.modelo api/src/services/violacao-g11.ts
npm run gates
rm -f api/src/services/violacao-g11.ts

# G12: endereço fixo fora de config/
cp docs/violacoes-proprias/G12-endereco-fixo-fora-de-config.ts.modelo api/src/services/violacao-g12.ts
npm run gates
rm -f api/src/services/violacao-g12.ts
```

### Calibração e hook de pre-commit

Contra o kit oficial do repositório base:

```bash
bash kit-gates/verificar.sh . "npm run gates"
# Resultado: 19/19 barrada, 0 avisos, git status limpo, código 0
```

O hook versionado em `.githooks/pre-commit` roda `node scripts/gates.mjs --pre-commit` (G1 e G2) antes de cada commit e bloqueia erro de tipo ou lint. O `npm run up` executa `git config core.hooksPath .githooks`, então ele já fica ativo em clone novo e em qualquer worktree sem passo manual.

Não há nenhuma supressão (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) em `api/src/` nem `web/src/`, e nenhum arquivo dessas pastas fica fora das verificações.

## Decisões

### Isolamento de cópias (worktrees)

- **Um Postgres por cópia.** O `docker-compose.yml` deixou a porta do host parametrizada (`BALCAO_DB_PORT`) e não fixa `container_name`. Cada cópia passa `-p balcao-<hash>` no `docker compose`, derivado do `realpath` da pasta, com volume próprio. Derrubar a `copia-b` nunca derruba o banco da `copia-a`.
- **Portas livres em IPv4 e IPv6.** `scripts/up.mjs` verifica bind em `127.0.0.1`, `0.0.0.0` e `::1` (tolerando `EADDRNOTAVAIL`/`EAFNOSUPPORT` em Linux sem IPv6) e evita portas já gravadas no estado de outras cópias.
- **CORS, API URL e anexos sem valor fixo.** `api/src/http/app.ts` recebe `CORS_ORIGIN` da configuração da cópia; `scripts/up.mjs` sobe o Vite com `--port <webPort> --strictPort` (sobrescrevendo o `5173` de `web/vite.config.ts`) e `web/src/config/env.ts` lê `VITE_API_URL` da cópia; `UPLOAD_DIR` aponta para um caminho absoluto exclusivo em `<tmpdir>/balcao-copies/<copyId>/uploads`. Usar `path.resolve` em `getUploadDir()` também fechou um bug latente do `res.sendFile` do Express, que devolve `500` se o caminho for relativo.
- **Processos desacoplados sem `setsid`.** No macOS não existe `setsid`, e matar só o PID pai deixa filhos segurando porta. O `up` sobe `tsx` (API e worker como processos separados) e `vite` direto com `spawn(..., { detached: true })` em Node.js, e o `down` encerra o grupo inteiro com `process.kill(-pid, 'SIGTERM')` (com fallback `SIGKILL`).
- **Repositório limpo durante a execução.** PIDs, estado e logs ficam fora do repositório (`<tmpdir>/balcao-copies/<copyId>/`); dentro da árvore só entram `api/.env` e `web/.env`, que o `.gitignore` já cobre. Todas as instalações usam `npm ci` para nunca mexer nos `package-lock.json`.

### Correção das violações legadas (mantendo a API idêntica)

- **Composition Root fora de `api/src/http/` (G4).** Mover o wiring das rotas para `api/src/http/app.ts` ainda violaria a G4, porque `app.ts` está dentro de `http/`. As cinco rotas e o `app.ts` viraram factories (`createApp`, `create*Router`) que recebem os serviços prontos, e a montagem dos repositórios ficou em `api/src/main.ts`. `HealthService` e `StatsService` tiraram o `prisma` direto das rotas `health.ts` e `stats.ts`.
- **Configuração sem quebrar testes unitários (G5 + G3).** O `api/src/config/env.ts` original fazia `schema.parse(process.env)` no top-level exigindo `DATABASE_URL`. Se os serviços e o `ai-client.ts` passassem a importá-lo direto, os testes unitários sem banco quebrariam. Troquei para `getConfig()`, `getDatabaseUrl()` (validado só quando o Prisma inicializa) e `getUploadDir()`.
- **Serviços sem Express nem HTTP (G6 + G7).** Criei `AppError` em `api/src/domain/errors.ts` (com `HttpError` herdando dele em `api/src/http/errors.ts`) e troquei a assinatura de `AttachmentService.upload` para receber `(user, ticketId, file)` em vez de `Request` do Express. A sugestão de resposta por IA saiu de `routes/tickets.ts` para `TicketService.suggestReply` → `integrations/ai-client.ts`.
- **Front desacoplado e sem ciclo na API (G8 + G9).** Os tipos de ticket do front foram declarados em `web/src/types/ticket.ts` (acabando com o `import type` de `../../../api/src/domain/ticket`), e `formatTicketRef` foi para `api/src/domain/ticket.ts`, quebrando o ciclo `ticket-service.ts` ↔ `notification-service.ts`.
- **Código morto, `any` e worker (G2 + G10 + G11).** Saíram todos os `any`, `catch (err)` sem uso e aviso de `react-hooks/exhaustive-deps`; saíram `api/src/utils/legacy-sla.ts`, `lodash`, `axios`, `calculateSlaDeadline`, `formatCurrency` e exports usados só no próprio arquivo; `triage-worker.ts` passou a usar `ticketRepository`. Os comportamentos testados pela `blackbox/` do upstream foram mantidos intactos (como `403` antes de `409` no `/resolve`, `404` para chamado de outro cliente e `413` sem `limits.fileSize` no `multer`).

### Documentação para agentes

- O `CLAUDE.md` original era uma armadilha: citava `api/src/controllers/`, `web/src/store/` e `npm run migrate` (nenhum existe), mandava usar `any`, `axios` e `npm install`, fixava portas e sugeria `kill -9`. Virou um ponteiro de uma linha para o `AGENTS.md`.
- O [AGENTS.md](AGENTS.md) na raiz tem **46 linhas** (`<= 60`) e concentra só o índice: comandos, contas da seed, regras G1–G12, restrições e onde está cada detalhe. Todo caminho e comando citado nele existe num clone limpo.

### O que fiz além do mínimo (e o que só apareceu rodando)

- **Checagem arquitetural em AST real do TypeScript (`scripts/check-arch.mjs`).** Em vez de regex ou ferramenta que ignora `import type`, o verificador usa a própria API do compilador `typescript` para inspecionar `import`, `import type`, `export ... from`, `import('...').Tipo` inline, `await import()`, `require()`, `globalThis.process.env`, `process['env']`, `import { env } from 'node:process'`, `import.meta['env']` e detectar ciclos por Tarjan em `api/src` e `web/src`. Roda em menos de 200 ms e não dá falso positivo em comentários nem strings.
- **Armadilha real do Vitest v5 no G3.** Na primeira rodada do `kit-gates`, 18 de 19 violações passaram e `G03-teste-falhando` deu `sem o arquivo`, além de o Vitest criar `api/.vitest/` sujando o `git status`. O motivo: no Vitest 5, `--reporter=json` grava em `api/.vitest/json/output.json` em vez de imprimir em `stdout`. Passar `--outputFile` para um arquivo em `os.tmpdir()` (removido no `finally`) resolveu os dois problemas de uma vez.
- **Validação ponta a ponta em clone limpo + duas worktrees.** Testei o fluxo inteiro do avaliador com `copia-a` (`4000`/`5173`) e `copia-b` (`4001`/`5174`) rodando ao mesmo tempo: `blackbox/` extraída do commit original do upstream (`e515681`) passou **8 de 8 arquivos (51 de 51 testes)** contra as duas cópias; CORS, triagem e anexos isolados conferidos; hook de pre-commit bloqueando tipo e lint nas duas cópias; `down` da `copia-b` mantendo `copia-a` respondendo `{"status":"ok","db":"ok"}`.

## Registro de incidentes

Os erros reais dos agentes durante o trabalho e os commits no harness que impedem cada repetição estão em [`docs/incidentes.md`](docs/incidentes.md).

## Observação: revisão em par com o agent-revisor

Esta entrega passou pelo processo de revisão em par que uso nos meus projetos com o [agent-revisor](https://github.com/ElderGil/agent-revisor): quem constrói não dá veredito sobre o próprio trabalho. O Antigravity (`Gemini 4 Neon`, `high`) construiu, o Codex (`GPT-6.2-Sol`, `medium`) auditou de forma independente (rodando os 11 passos, sondas adversariais extras, clone limpo e verificação manual dos dois fronts no Chrome) e eu decidi no portão.

| Rodada | Commit | Veredito do auditor (Codex — GPT-6.2-Sol medium) | O que mudou por causa dela |
|---|---|---|---|
| 1 | `f66b6b4` | rejeitado (6 achados) | Exclusões de `dist` restritas aos diretórios reais de build (`.gitignore`, ESLint, `check-arch.mjs`); resolução de imports `.js` para TS no G9; `includeEntryExports` e desativação do plugin `vitest` no Knip para pegar exports em `*.test.ts` (G10); rastreio léxico de aliases de `node:process` no G5; `web/tsconfig.node.json` cobrindo `web/vite.config.ts` no G1/G2; `npm ci` de `blackbox/` incluído no `npm run up` (`cff3d69`) |
| 2 | `cff3d69` | rejeitado (1 achado) | Os 6 achados anteriores foram fechados; o auditor encontrou que `.tsx` sem uso em `api/src/` escapava do glob `src/**/*.ts` no Knip. Ampliei `knip.json` e `eslint.config.mjs` para cobrir `{ts,tsx,mts,cts,js,jsx,mjs,cjs}` (`1322ee7`) |
| 3 | `1322ee7` | aprovado sem bloqueadores | Cobertura de extensões `.tsx`/`.jsx`/`.mjs`/`.cjs` fechada, linha de base limpa, kit oficial 19/19 `barrada` e `git status` limpo (`blackbox/` 51/51 em clone limpo e nas duas worktrees + validação manual dos dois fronts no Chrome já confirmados na rodada 2). Após a aprovação, removi a variável morta `WEB_PORT` em `scripts/up.mjs` e alinhei a documentação (`dbaa083`). |
