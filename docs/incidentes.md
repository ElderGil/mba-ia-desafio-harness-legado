# Registro de Incidentes do Harness

Este arquivo registra erros reais cometidos por agentes durante a construção do harness do Balcão e a mudança concreta no harness feita para impedir cada repetição.

---

## Incidente 1 — Relatório/cache do Vitest sujou o `git status` durante execução dos gates

- **O que aconteceu:** Ao implementar o gate G3 em `scripts/gates.mjs` chamando `vitest run --reporter=json`, o agente assumiu que o Vitest v5 escrevia apenas em `stdout` sem criar artefatos no repositório. Na primeira execução de `npm run gates`, surgiu a pasta não rastreada `api/.vitest/` dentro da árvore Git, o que viola a exigência de repositório limpo do `kit-gates/verificar.sh`.
- **Mudança no harness que impede repetição:** Adicionado `.vitest` ao `.gitignore` e ajustada a chamada do Vitest em `scripts/gates.mjs` para impedir que artefatos de execução sujem o estado do repositório (evoluído na correção definitiva do Incidente 2).
- **Commit:** `4744722`

---

## Incidente 2 — Gate G3 caiu no fallback genérico e falhou no `kit-gates` (`sem o arquivo`)

- **O que aconteceu:** Ao calibrar os gates com `bash kit-gates/verificar.sh . "npm run gates"`, 18 de 19 violações foram barradas, mas `G03-teste-falhando` retornou `sem o arquivo`. A causa real foi que o Vitest v5, ao receber `--reporter=json` sem `--outputFile`, grava o JSON em `api/.vitest/json/output.json` em vez de imprimi-lo no `stdout`. Como o parser em `scripts/gates.mjs` procurava `{` no `stdout`, ele não achava o JSON e caía no fallback `G3 api/vitest.config.mts`, omitindo o nome do arquivo de teste que falhou (`conferencia.test.ts`).
- **Mudança no harness que impede repetição:** `scripts/gates.mjs` passou a invocar o Vitest com `--outputFile` apontando para um arquivo temporário em `os.tmpdir()`, ler o JSON estruturado desse arquivo para extrair o caminho exato de cada suíte com falha e remover o arquivo temporário em bloco `finally`. Após a mudança, `kit-gates/verificar.sh` passou com 19/19 violações `barrada` e `git status` limpo.
- **Commit:** `fdc4165`

---

## Incidente 3 — Subida de worktree ignorava portas em IPv6 `::1` e falhava sem diagnóstico quando o Docker estava parado

- **O que aconteceu:** Na primeira versão de `scripts/up.mjs`, o agente validou disponibilidade de portas apenas em `127.0.0.1` e `0.0.0.0` (deixando de detectar conflitos em `::1`, interface padrão do Vite em `localhost` no macOS) e delegou a verificação do Docker diretamente ao `docker compose up`, produzindo erros pouco claros quando o daemon não estava iniciado.
- **Mudança no harness que impede repetição:** `scripts/up.mjs` passou a verificar bind também em `::1` (tolerando `EADDRNOTAVAIL`/`EAFNOSUPPORT` em ambientes Linux sem IPv6), subir o Vite acessível em `localhost` sem amarrar só IPv4 e executar um pré-check explícito (`docker info`) com mensagem clara antes de tentar subir o Postgres da cópia.
- **Commit:** `b15a29e`
