# Balcão — Harness de Engenharia para Legado

Central de chamados (`api/` em Express + Prisma + Postgres + worker separado de triagem; `web/` em React + Vite) equipada com harness de execução isolada por worktree, gates determinísticos (G1–G12), hook de pre-commit e documentação enxuta para agentes. A API HTTP e a IA em modo fake permanecem idênticas ao comportamento original.

---

## Como rodar

### Pré-requisitos

- Linux ou macOS
- Docker (com Docker Compose v2)
- Git
- Node.js LTS (`>= 22`)

### Comandos

```bash
# 1. Subir a cópia inteira (instala deps com npm ci, ativa pre-commit, sobe Postgres,
#    gera Prisma Client, aplica migrations, roda seed idempotente, sobe API, worker e front)
npm run up

# 2. Rodar todos os gates (G1 a G12) sem parar na primeira falha
npm run gates

# 3. Derrubar apenas esta cópia (sem afetar outras worktrees)
npm run down
```

Ao terminar, `npm run up` imprime exatamente os recursos alocados para aquela cópia:

- **Cópia:** identificador único (`copyId` derivado do caminho absoluto da worktree)
- **API:** URL da API sem barra final (ex.: `http://localhost:4000`)
- **Front:** URL do Vite (ex.: `http://localhost:5173`)
- **Banco:** `DATABASE_URL` e nome do projeto Compose isolado (`balcao-<copyId>`)
- **Pasta de anexos:** caminho absoluto exclusivo em `<tmpdir>/balcao-copies/<copyId>/uploads`
- **Logs:** caminho dos logs de `api`, `worker` e `web`

Rodar `npm run up` novamente sem derrubar antes é idempotente: reaproveita processos/portas saudáveis, reaplica migrations/seed sem duplicar dados e mantém as contas da seed funcionando.

### Rodando duas worktrees simultâneas

```bash
git worktree add ../copia-b
cd ../copia-b
npm run up
```

Cada worktree recebe automaticamente portas livres distintas (Postgres, API e Vite), container/volume Postgres próprio, `UPLOAD_DIR` exclusivo, `CORS_ORIGIN` ajustado para o próprio front, `VITE_API_URL` apontando para a própria API e worker dedicado.

---

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

---

## Gates

O comando `npm run gates` executa todas as 12 invariantes sem interromper na primeira falha e imprime ao final uma linha por violação no formato `<ID> <arquivo>` (incluindo o nome da dependência em G10), saindo com código `1` se houver qualquer violação.

| ID | Invariante | Ferramenta |
|---|---|---|
| **G1** | Zero erro de tipo em `api/` e `web/`. | `tsc --noEmit` (`scripts/gates.mjs`) |
| **G2** | Lint sem erro e sem warning em `api/` e `web/`, incluindo variável/import sem uso e `any` explícito. | ESLint 9 + `typescript-eslint` + `eslint-plugin-react-hooks` (`eslint.config.mjs`) |
| **G3** | Testes unitários da API (`api/src/**/*.test.ts`) passam sem depender de banco. | Vitest com `--outputFile` temporário (`scripts/gates.mjs`) |
| **G4** | Nada em `api/src/http/` importa `@prisma/client` nem `api/src/repositories/`. | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G5** | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/`. | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G6** | Nada em `api/src/services/` importa `express`, `multer` ou `api/src/http/` (inclusive `import type`, `import()`, `require`). | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G7** | `openai` só é importado em `api/src/integrations/`. | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G8** | Nada em `web/` importa arquivos de `api/` (inclusive `import type`). | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G9** | Nenhum import circular em `api/src/` nem em `web/src/`. | Detecção de SCC/Tarjan sobre grafo AST (`scripts/check-arch.mjs`) |
| **G10** | Nenhum arquivo sem uso, export sem uso (valor ou tipo) ou dependência sem uso em `api/` e `web/`. | Knip (`knip.json`, lendo `files`, `exports`, `types`, `dependencies` e `devDependencies`) |
| **G11** *(própria)* | `@prisma/client` em `api/src/` restrito a `api/src/repositories/` (fora `http/`, que já é G4), e `api/src/http/` não importa `api/src/integrations/` diretamente. **Motivação:** o legado instanciava `new PrismaClient()` direto em `triage-worker.ts` (duplicando conexão fora da camada de dados) e chamava IA direto da rota `tickets.ts` pulando `services/`. | Analisador AST TypeScript (`scripts/check-arch.mjs`) |
| **G12** *(própria)* | Proibido manter endereços, portas padrão, caminhos compartilhados ou segredos fixos (`localhost:4000`, `localhost:5173`, `127.0.0.1:4000`, `127.0.0.1:5173`, `/tmp/balcao`, `dev-secret`) fora de `api/src/config/` e `web/src/config/`. **Motivação:** mesmo sem `process.env`, literais hardcoded quebram o isolamento entre worktrees (como o CORS fixo em `app.ts` e os fallbacks no front/anexos). | Analisador AST TypeScript (`scripts/check-arch.mjs`) |

### Validando com o `kit-gates`

```bash
bash kit-gates/verificar.sh . "npm run gates"
```

### Aplicando os exemplos de violação das regras próprias (G11 e G12)

Os exemplos ficam versionados em `docs/violacoes-proprias/` com extensão `.modelo` (para não interferirem na linha de base):

```bash
# Testar G11 (@prisma/client fora de api/src/repositories/)
cp docs/violacoes-proprias/G11-prisma-no-servico.ts.modelo api/src/services/violacao-g11.ts
npm run gates
rm -f api/src/services/violacao-g11.ts

# Testar G12 (endereço fixo fora de config/)
cp docs/violacoes-proprias/G12-endereco-fixo-fora-de-config.ts.modelo api/src/services/violacao-g12.ts
npm run gates
rm -f api/src/services/violacao-g12.ts
```

### Hook de pre-commit

O hook versionado em `.githooks/pre-commit` roda `node scripts/gates.mjs --pre-commit` (gates **G1** de tipo e **G2** de lint), bloqueando commits com erro de tipo ou violação de lint. Ele é ativado automaticamente em clones novos e worktrees pelo `npm run up` via `git config core.hooksPath .githooks`.

---

## Decisões

### 1. Isolamento de cópias (worktrees)
- **Um Postgres por cópia via Compose project único:** `docker-compose.yml` usa porta parametrizada (`BALCAO_DB_PORT`) e nenhum `container_name` fixo; `scripts/up.mjs` calcula `balcao-<sha256(realpath).slice(0,8)>` para isolar container e volume. Assim `npm run down` em uma worktree nunca derruba o banco de outra.
- **Alocação de portas livres (IPv4 + IPv6):** `scripts/up.mjs` testa disponibilidade em `127.0.0.1`, `0.0.0.0` e `::1`, evitando também portas já gravadas no estado de outras cópias.
- **CORS, API URL e anexos dinâmicos:** `api/src/http/app.ts` recebe `CORS_ORIGIN` da configuração da cópia; `web/vite.config.ts` e `web/src/config/env.ts` recebem porta e `VITE_API_URL` da cópia; `UPLOAD_DIR` aponta para caminho absoluto exclusivo fora do repositório (`<tmpdir>/balcao-copies/<copyId>/uploads`), evitando conflito de anexos e erros de caminho relativo em `res.sendFile`.
- **Gerenciamento de processos cross-platform:** `scripts/up.mjs` inicia `tsx` (API e worker separados) e `vite` com `detached: true` em Node.js (dispensando `setsid`, ausente no macOS), e `scripts/down.mjs` encerra cada grupo de processos com `process.kill(-pid, 'SIGTERM')` (com fallback `SIGKILL`).
- **Repositório limpo durante execução:** PIDs, estado e logs ficam em `<tmpdir>/balcao-copies/<copyId>/`; apenas `api/.env` e `web/.env` (já no `.gitignore`) são gravados na árvore. Dependências são instaladas com `npm ci` para não alterar os `package-lock.json`.

### 2. Correção das violações legadas (sem alterar o contrato HTTP)
- **G4 e Composition Root:** `api/src/http/app.ts` e as 5 rotas foram convertidos em factories (`createApp`, `create*Router`) que recebem serviços por injeção; toda instanciação de repositórios foi centralizada em `api/src/main.ts` (fora de `api/src/http/`). Criados `HealthService` e `StatsService` para eliminar acessos diretos ao Prisma nas rotas.
- **G5 e compatibilidade com testes unitários (G3):** toda leitura de ambiente foi centralizada em `api/src/config/env.ts` (`getConfig()`, `getDatabaseUrl()`, `getUploadDir()`) e `web/src/config/env.ts`, sem exigir `DATABASE_URL` no import top-level para que os testes unitários rodem sem banco.
- **G6 e G7:** criado `AppError` em `api/src/domain/errors.ts` (com `HttpError` herdando dele em `api/src/http/errors.ts`), removendo qualquer import de `express` ou `api/src/http/` em `api/src/services/` (incluindo o `import type { Request }` em `attachment-service.ts` e o `await import('../http/errors')` em `attachment-service.test.ts`). A lógica de sugestão por IA foi movida da rota `tickets.ts` para `TicketService.suggestReply` → `integrations/ai-client.ts`.
- **G8 e G9:** os tipos de ticket usados pelo front foram declarados em `web/src/types/ticket.ts` (eliminando `import type` cruzando para `api/`); `formatTicketRef` foi movido para `api/src/domain/ticket.ts`, quebrando o ciclo `ticket-service.ts` ↔ `notification-service.ts`.
- **G2, G10 e G11:** removidas todas as ocorrências de `any`, `catch (err)` sem uso e aviso de `react-hooks/exhaustive-deps`; removidos `api/src/utils/legacy-sla.ts`, `lodash`, `axios` e exports mortos/locais; `api/src/jobs/triage-worker.ts` passou a usar `ticketRepository` em vez de instanciar `PrismaClient` diretamente. Todos os comportamentos da suíte `blackbox/` foram preservados (incluindo `403` antes de `409` em `/resolve`, `404` para outro cliente e `413` sem `limits.fileSize` no `multer`).

### 3. Documentação para agentes
- O `CLAUDE.md` original continha caminhos fictícios (`api/src/controllers/`, `web/src/store/`), scripts inexistentes (`npm run migrate`) e regras que induziam violações de gates (`any`, `axios`, `npm install`, `kill -9`, portas fixas). Ele foi substituído por um ponteiro direto para o `AGENTS.md`.
- O `AGENTS.md` raiz foi escrito como índice enxuto (menos de 60 linhas), com todos os comandos e caminhos verificáveis num clone limpo.

---

## Registro de incidentes

Os erros reais de agentes durante o trabalho e os commits no harness que impedem sua repetição estão documentados em [`docs/incidentes.md`](docs/incidentes.md).
