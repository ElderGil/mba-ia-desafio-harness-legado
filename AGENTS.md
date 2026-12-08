# Balcão — Guia de Entrada para Agentes

Central de chamados (`api/` Express + Prisma + Postgres + worker; `web/` React + Vite). IA roda em modo fake por padrão.

## Comandos principais

- Subir cópia isolada (instala com `npm ci`, ativa hooks, migra, roda seed idempotente, sobe API, worker e front): `npm run up`
- Derrubar apenas esta cópia: `npm run down`
- Rodar todos os gates (G1–G12): `npm run gates`
- Verificar gates contra violações do kit: `bash kit-gates/verificar.sh . "npm run gates"`
- Testes caixa-preta (com uma cópia no ar, informe a URL impressa pelo `up`): `API_URL=http://localhost:4000 npm --prefix blackbox test`

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Regras de arquitetura e qualidade (G1–G12)

- **G1/G2/G3:** zero erro de tipo (`tsc --noEmit`), zero erro/warning de lint (sem `any`, sem variável/import sem uso), testes unitários (`api/src/**/*.test.ts`) verdes. Sem supressões (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`).
- **G4:** `api/src/http/` nunca importa `@prisma/client` nem `api/src/repositories/` (composição fica em `api/src/main.ts`).
- **G5:** `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/`.
- **G6:** `api/src/services/` nunca importa `express`, `multer` ou `api/src/http/` (incluindo `import type` e `import()`).
- **G7:** `openai` só em `api/src/integrations/`.
- **G8:** `web/` nunca importa arquivos de `api/` (incluindo `import type`).
- **G9:** zero import circular em `api/src/` e `web/src/`.
- **G10:** zero arquivo, export (valor ou tipo) ou dependência sem uso em `api/` e `web/`.
- **G11:** `@prisma/client` só em `api/src/repositories/`; `api/src/http/` não importa `api/src/integrations/`.
- **G12:** zero URL/porta/caminho/segredo fixo (`localhost:4000`, `localhost:5173`, `/tmp/balcao`, `dev-secret`) fora de `api/src/config/` e `web/src/config/`.

## Restrições inegociáveis

- Não alterar contrato HTTP da API (validado por `blackbox/`), contas da seed nem as pastas fixas (`api/src/{config,domain,http,services,repositories,integrations,main.ts,jobs/triage-worker.ts}`, `web/src`, `web/src/main.tsx`).
- Use `npm ci` (nunca `npm install`) para não sujar os `package-lock.json`.
- O worker continua processo separado da API; cada worktree tem portas, banco e pasta de anexos próprios.

## Onde está o detalhe

- Visão geral, decisões e teste das regras próprias: `README.md`
- Registro de incidentes do harness: `docs/incidentes.md`
- Implementação dos gates e regras: `scripts/gates.mjs`, `scripts/check-arch.mjs`, `eslint.config.mjs`, `knip.json`
- Scripts de ambiente e hook de pre-commit: `scripts/up.mjs`, `scripts/down.mjs`, `.githooks/pre-commit`
- Exemplos de violação das regras próprias: `docs/violacoes-proprias/`
