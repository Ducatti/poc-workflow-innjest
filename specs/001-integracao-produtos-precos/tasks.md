# Tasks 001 — Etapas de implementação

> ✅ **Todas as etapas concluídas em 2026-08-07.** Resultado e evidências na
> [tabela de aceite](spec.md#6-critérios-de-aceite). Três desvios do plano estão
> registrados em [Desvios](#desvios) no fim deste arquivo.

Ordem deliberada, de dentro para fora, seguindo a receita do
[CLAUDE.md](../../CLAUDE.md#receita-adicionar-um-endpoint). Cada etapa termina com
`npm run check` verde e é commitável isolada.

Rastreabilidade: cada etapa aponta os requisitos ([spec.md](spec.md#4-requisitos-funcionais))
que fecha. Requisito sem etapa é buraco de planejamento; etapa sem requisito é
escopo inventado.

| # | Etapa | Fecha | Novos arquivos |
|---|---|---|---|
| 0 | Fundação | RNF-01 | 2 |
| 1 | Domínio | RF-09, INV-* | 8 |
| 2 | Ports | RNF-03 | 6 |
| 3 | Orquestração | RF-07, RF-10–16, RF-21–23 | 4 |
| 4 | Ingestão (application) | RF-03 | 6 |
| 5 | Adaptadores de saída | RF-17–19, RNF-06 | 10 |
| 6 | Adaptador HTTP | RF-01–06, RF-29 | 11 |
| 7 | Adaptador Inngest | RF-13–15, RF-20, RF-24 | 12 |
| 8 | Composition root | — | 1 |
| 9 | Docker | RF-25–28 | 3 |
| 10 | Testes de ponta | CA-01–14 | 3 |
| 11 | Documentação | — | 0 |
| 12 | Aceite | CA-15 | 1 |

---

## Etapa 0 — Fundação

Nada de negócio aqui. Só o que, se ficar para depois, obriga a refazer as etapas
seguintes.

- [ ] `npm i inngest@^4.16.0 pg` e `npm i -D @types/pg @inngest/test`
- [ ] `eslint.config.mjs`: acrescentar `'inngest'`, `'inngest/*'`, `'pg'` a `FRAMEWORKS`
- [ ] `src/main/config.ts` — `loadConfig()` lê o ambiente da
      [tabela do plan](plan.md#7-configuração), aplica default, lança se faltar
      obrigatória, devolve `AppConfig` congelado
- [ ] `src/main/config.test.ts` — default aplicado; ausência de obrigatória lança
      com nome da variável na mensagem; `INNGEST_DEV=0` passa a exigir as chaves
- [ ] `.env.example` com todas as variáveis, comentadas

**Verificação.** `npm run check`. Confirmar que a guarda pegou: colar
`import { Inngest } from 'inngest'` num arquivo de `application/` e ver
`npm run lint` falhar. Remover em seguida.

> A guarda do lint é o que sustenta o ADR-001. Sem ela, o port `StepRunner` é
> decoração e nada impede o próximo dev de importar `step` no use case.

---

## Etapa 1 — Domínio

Camada mais interna, zero import de fora. Regras em
[contracts/domain-invariants.md](contracts/domain-invariants.md).

- [ ] `src/domain/errors/domain.errors.ts` — acrescentar, cada um só com `code`:
      `ArtigoInvalidoError`, `SkuInvalidoError`, `PrecoInvalidoError`,
      `PayloadInvalidoError` (carrega `falhas: FalhaIntegracao[]`),
      `CoreIndisponivelError` (carrega `retryAfterSegundos?`),
      `CoreRejeitouIntegracaoError`, `ArtigoPaiFalhouError`
- [ ] `src/domain/entities/integracao-resultado.ts` — `TipoIntegracao`,
      `TipoItem`, `FalhaIntegracao`, `IntegracaoResultado`,
      `criarResultado({ recebidos, integrados, falhas })` derivando
      `status: PARCIAL | FALHA`
- [ ] `src/domain/entities/sku.ts` — `Sku`, `CreateSkuInput`, `createSku` (INV-S01–S08)
- [ ] `src/domain/entities/artigo.ts` — `Artigo`, `ArtigoOpcionais`, `Tag`,
      `CreateArtigoInput`, `createArtigo` (INV-A01–A10, chama `createSku`)
- [ ] `src/domain/entities/preco.ts` — `Preco`, `CreatePrecoInput`, `createPreco` (INV-P01–P06)
- [ ] `+ 4 arquivos de teste`, um caso por invariante, mais o caminho felizes com
      os dois payloads do prompt — incluindo o "Produto Mínimo", que é o que prova
      que campo opcional é de fato opcional (P-06)

**Verificação.** `npx vitest run src/domain` — toda invariante da tabela com um
teste que a viola e um que a satisfaz.

**Cuidado.** String vazia em campo opcional é *ausente*, não inválida. O payload
do prompt usa `""` em `CorSecundaria`, `CorHexadecimalSecundaria` e
`Vitrine4_Descricao`; tratar como valor rejeitaria payload legítimo.

---

## Etapa 2 — Ports

Só interface. Nenhum arquivo desta etapa gera código executável.

- [ ] `src/application/ports/step-runner.ts` — `StepRunner`, `StepOutcome`,
      `StepFailure` ([ADR-001](plan.md#adr-001--orquestração-no-use-case-durabilidade-como-port))
- [ ] `src/application/ports/core-produto.gateway.ts` — `integrarArtigo(artigo)`,
      `integrarSku(sku)`
- [ ] `src/application/ports/core-preco.gateway.ts` — `integrarPreco(preco)`
- [ ] `src/application/ports/client-callback.gateway.ts` — `notificarFalhas(url, relatorio)`
- [ ] `src/application/ports/integration-queue.ts` — `enfileirarProdutos`, `enfileirarPrecos`
- [ ] `src/application/ports/database-probe.ts` — `ping(): Promise<boolean>`

**Verificação.** `npm run typecheck`. Ports estão em `coverage.exclude`, então não
mexem na cobertura.

**Por que dois ports para o core.** O use case de preço não precisa saber que
existe `integrarArtigo`. Um adapter só implementa os dois.

---

## Etapa 3 — Orquestração

O coração da POC. Nenhum import de Inngest, nenhum de Fastify, nenhuma rede.

- [ ] `src/test/fakes.ts` — `createFakeStepRunner()`: executa `fn()` na hora,
      acumula `ids: string[]` na ordem de chamada, aceita `falhasPorId` para
      programar falha. Mais dublês de `CoreProdutoGateway`, `CorePrecoGateway`,
      `ClientCallbackGateway`, `IntegrationQueue`, `DatabaseProbe`
- [ ] `src/application/use-cases/integrar-produtos.usecase.ts`
      — `execute(input, steps)`:
      1. `steps.run('validar-payload', …)` → `createArtigo` em todos, acumulando;
         se houve falha, monta relatório, chama callback e lança `PayloadInvalidoError`
      2. para cada artigo: `steps.tryRun('artigo:<sku>', …)`
      3. artigo ok → para cada SKU: `steps.tryRun('sku:<artigo>:<sku>', …)`
      4. artigo falhou → SKUs entram como `ARTIGO_PAI_FALHOU`, segue o laço
      5. houve falha → `steps.run('callback-falhas', …)`
      6. devolve `IntegracaoResultado`
- [ ] `src/application/use-cases/integrar-precos.usecase.ts` — mesmo desenho,
      um `tryRun` por registro
- [ ] `+ 2 arquivos de teste` cobrindo:
      - ordem exata dos ids (`['validar-payload','artigo:A','sku:A:1','sku:A:2','artigo:B',…]`)
      - artigo falha → **nenhum** id `sku:<aquele artigo>:*` foi chamado (RF-11)
      - SKU falha → laço continua, outros SKUs e artigos integrados (RF-12)
      - run limpa → callback **não** chamado (RF-22)
      - run com falha → callback chamado **uma** vez, corpo conforme
        [contracts/callback.md](contracts/callback.md) (RF-21)
      - payload inválido → zero chamada de gateway, callback chamado,
        `PayloadInvalidoError` lançado (RF-08)
      - `recebidos` conta artigos **e** SKUs

**Verificação.** `npx vitest run src/application`. Se estes testes passam, a POC
está funcionalmente correta — as etapas seguintes são transporte.

---

## Etapa 4 — Ingestão (application)

- [ ] `src/application/use-cases/enfileirar-integracao-produtos.usecase.ts` —
      gera `requestId` se ausente (`crypto.randomUUID`), publica pelo port,
      devolve `{ requestId, eventId, artigos, skus }`
- [ ] `src/application/use-cases/enfileirar-integracao-precos.usecase.ts`
- [ ] `src/application/use-cases/verificar-prontidao.usecase.ts` — `ping` do probe,
      nunca lança (probe fora do ar é `false`, não exceção que virasse 500)
- [ ] `+ 3 arquivos de teste`

**Verificação.** `npx vitest run src/application`. `requestId` informado é
preservado; ausente vira UUID (RF-03).

---

## Etapa 5 — Adaptadores de saída

Onde a tradução HTTP → domínio acontece. A tabela de status é o que faz o retry
do Inngest valer a pena.

- [ ] `src/infrastructure/http/fetch-json.ts` — `fetch` global + `AbortSignal.timeout`;
      traduz status conforme
      [contracts/core-api.md](contracts/core-api.md#tradução-de-resposta--erro-de-domínio);
      lê `Retry-After` (segundos ou HTTP-date) no 429; trunca corpo em 500 chars
- [ ] `src/infrastructure/http/mappers/core-request.mapper.ts` — `Artigo` → corpo de
      `/Artigo` (**sem** `Skus`), `Sku` + `artigoSku` → corpo de `/SKU`,
      `Preco` → corpo de `/Preco`. Opcional ausente é **omitido**, não `null`
- [ ] `src/infrastructure/http/core.gateway.ts` — `CoreHttpGateway` implementando
      `CoreProdutoGateway` e `CorePrecoGateway`; header `X-API-Key`
- [ ] `src/infrastructure/http/client-callback.gateway.ts` — `POST` no `callbackUrl`;
      4xx não-retentável, 5xx/timeout retentável
- [ ] `src/infrastructure/persistence/postgres.pool.ts` — `Pool` do `pg` +
      `DatabaseProbe` com `SELECT 1`; `close()` para o shutdown
- [ ] `+ 5 arquivos de teste` com `fetch` stubado: cada linha da tabela de status,
      timeout, `Retry-After`, corpo truncado, segredo ausente da mensagem (RNF-07)

**Verificação.** `npx vitest run src/infrastructure`.

**Cuidado.** `AbortSignal.timeout` rejeita com `TimeoutError`, não `AbortError`.
Testar o caminho de verdade, não o que a intuição sugere.

---

## Etapa 6 — Adaptador HTTP

- [ ] `src/presentation/http/schemas/integracao.schemas.ts` — TypeBox conforme
      [contracts/http-api.md](contracts/http-api.md); `Static<>` para cada tipo;
      `examples` com os payloads do prompt; acrescentar a `sharedSchemas`
- [ ] `src/presentation/http/presenters/integracao.presenter.ts` — resultado de
      enfileiramento → DTO do contrato
- [ ] `src/presentation/http/controllers/integracao.controller.ts` — recebe DTO,
      devolve DTO. Sem `FastifyRequest`/`FastifyReply`
- [ ] `src/presentation/http/controllers/health.controller.ts` — readiness
- [ ] `src/presentation/http/routes/integracao.routes.ts` — dois `POST`, `schema`
      com response `202` e `400`
- [ ] `src/presentation/http/routes/health.routes.ts` — acrescentar `/health/ready`
      (200 / 503), sem tocar em `/health` (RF-29)
- [ ] `src/presentation/http/error-mapper.ts` — `PAYLOAD_INVALIDO: 400`,
      `ARTIGO_INVALIDO: 400`, `SKU_INVALIDO: 400`, `PRECO_INVALIDO: 400`,
      `CORE_INDISPONIVEL: 502`, `CORE_REJEITOU_INTEGRACAO: 502`
- [ ] `src/presentation/http/server.ts` — `AppDependencies` ganha
      `enfileirarProdutos`, `enfileirarPrecos`, `verificarProntidao`,
      `inngest: { client, functions }`; registrar as rotas e o `serve()`
- [ ] `+ 3 arquivos de teste` (schemas/presenter/controller) e integração das rotas

**Verificação.** `npm run check`; abrir `/docs` e conferir os dois endpoints com
exemplo (RF-06).

**Cuidado.** Erro de domínio novo sem entrada em `STATUS_BY_DOMAIN_CODE` cai em
500 de propósito. Isso é o passo 9 da receita do CLAUDE.md, e é o mais esquecido.

---

## Etapa 7 — Adaptador Inngest

Tudo em `presentation/inngest/`, conforme
[ADR-002](plan.md#adr-002--todo-o-código-inngest-em-presentationinngest--precisa-de-sign-off).

- [ ] `client.ts` — `createInngestClient(config)`: `id`, `isDev`, `baseUrl`,
      `eventKey`, `signingKey`, `logger`. **Em v4 é aqui**, não no `serve()`
- [ ] `events.ts` — `eventType('integracao/produtos.recebidos', { schema: staticSchema<…>() })`
      e o par de preços
- [ ] `failure-codec.ts` — `encode`/`decode` de `<CODE>: <mensagem>`, conjunto de
      códigos conhecidos, fallback `ERRO_DESCONHECIDO`
      ([ADR-003](plan.md#adr-003--propagar-código-de-erro-pela-fronteira-de-serialização-do-passo))
- [ ] `error-mapper.ts` — `DomainError` → `NonRetriableError` |
      `RetryAfterError` | `Error`, aplicando a política RF-17–19 e o codec
- [ ] `step-runner.ts` — `toStepRunner(step): StepRunner`; `run` propaga,
      `tryRun` captura e devolve `StepOutcome`
- [ ] `integration-queue.adapter.ts` — `InngestIntegrationQueue` usando
      `produtosRecebidos.create(...)` e `inngest.send`
- [ ] `functions/integracao-produtos.function.ts` — `createFunction` com a config de
      [contracts/events.md](contracts/events.md#configuração-das-funções)
      (`retries: 3`, `idempotency`, `concurrency`, `onFailure`); handler chama
      `useCase.execute(event.data, toStepRunner(step))`
- [ ] `functions/integracao-precos.function.ts`
- [ ] `functions/index.ts` — `buildInngestFunctions(deps)`
- [ ] `+ 3 arquivos de teste` (codec com round-trip, error-mapper, step-runner)

**Verificação.** `npm run check`.

**Cuidados de v4** — cada um destes é um exemplo v3 que não compila:
- `triggers` vai **dentro** da config, não como 2º argumento
- não existe `EventSchemas` no cliente; é `eventType()`
- `signingKey`/`baseUrl` são do cliente, não do `serve()`
- default é *cloud*: sem `isDev`/`INNGEST_DEV=1` o SDK tenta a nuvem e falha
- `serveHost` virou `serveOrigin`

---

## Etapa 8 — Composition root

- [ ] `src/main/tokens.ts` — token por dependência nova
- [ ] `src/main/container.ts` — wiring da [seção 5 do plan](plan.md#5-composição)
- [ ] `src/main/main.ts` — `loadConfig()`, `port`/`host` do config,
      `SIGTERM`/`SIGINT` fechando o `Pool` e o servidor
- [ ] `src/main/container.test.ts` — o grafo resolve inteiro sem lançar

**Verificação.** `npm run check` e `npm run dev` — o processo sobe e
`GET /api/inngest` responde.

> Passo 8 da receita do CLAUDE.md. Nada descobre use case sozinho; esquecer aqui
> só aparece em runtime.

---

## Etapa 9 — Docker

- [ ] `docker/core-mock/server.mjs` — `node:http`, contrato de
      [contracts/core-api.md](contracts/core-api.md#core-mock), gatilhos
      `FAIL-`/`REJECT-`/`THROTTLE-`, `GET /_requests` para auditoria
- [ ] `docker/core-mock/Dockerfile` — `node:22-alpine`, sem `npm install`
- [ ] `docker/callback-mock/{server.mjs,Dockerfile}` — cliente falso: recebe o
      relatório, confere contra [contracts/callback.md](contracts/callback.md),
      e oferece `/callback-fail` (500) e `/callback-reject` (400)
- [ ] `docker/postgres/init/01-databases.sql` — `CREATE DATABASE inngest;`
      (o banco `poc` vem do `POSTGRES_DB`)
- [ ] `docker-compose.yml` — `postgres` (healthcheck `pg_isready`),
      `inngest` (`inngest dev -u http://app:3000/api/inngest`, portas 8288/8289),
      `core-mock`, `callback-mock`,
      `app` (`INNGEST_DEV=1`, `INNGEST_BASE_URL=http://inngest:8288`,
      `depends_on: service_healthy`) + bloco comentado da variante
      `inngest start` com `INNGEST_POSTGRES_URI` ([ADR-005](plan.md#adr-005--inngest-dev-no-compose-inngest-start-documentado))
- [ ] `Dockerfile` — checar se o build ainda cobre os arquivos novos
- [ ] `.dockerignore` — garantir que `specs/` e `prompts/` não vão para a imagem

**Verificação (CA-13).**

```bash
docker compose up -d --build
docker compose ps                      # 4 serviços saudáveis
curl localhost:3000/health/ready       # 200 {"status":"ok"}
open http://localhost:8288             # app sincronizado, 2 funções listadas
```

**Cuidado.** `-u` aponta para `http://app:3000/...` (DNS interno do compose), não
`localhost`. Dentro do container do Inngest, `localhost` é ele mesmo — erro que
custa uma hora de "por que o app não sincroniza".

---

## Etapa 10 — Testes de ponta

- [ ] `src/presentation/inngest/functions/integracao-produtos.function.test.ts` —
      `InngestTestEngine`: ids de passo corretos via `ctx.step.run`, `state` por
      passo, `NonRetriableError` em payload inválido, callback só com falha
      (CA-03, CA-09, CA-10)
- [ ] `src/presentation/inngest/functions/integracao-precos.function.test.ts` (CA-12)
- [ ] `src/presentation/http/integracao.routes.test.ts` — 202 com os payloads do
      prompt, 400 sem `Artigo_Sku`, `requestId` gerado, `/health/ready` nos dois
      estados (CA-01, CA-02, CA-14)
- [ ] `npm run test:coverage` — thresholds atuais sem exclusão nova (RNF-04)

**Verificação.** `npm run check` + `npm run test:coverage`.

---

## Etapa 11 — Documentação

- [ ] `README.md` — stack com Inngest e Postgres; seção "Workflows" com o diagrama;
      endpoints novos; roteiro de demo; corrigir as referências a
      `docker/docker-compose.yml` (o arquivo está na raiz)
- [ ] `CLAUDE.md` — receita "adicionar um workflow" ao lado da de endpoint;
      anti-padrões novos: não importar `inngest` em `application/`, não orquestrar
      no `createFunction`, id de passo derivado de chave de negócio
- [ ] `specs/001-.../spec.md` — status `Draft` → `Implementado`

---

## Etapa 12 — Aceite

- [ ] Roteiro manual de CA-01, CA-04, CA-05, CA-08, CA-11, CA-13 em
      `specs/001-integracao-produtos-precos/demo.md`, com os `curl` prontos
- [ ] Marcar cada CA da [tabela de aceite](spec.md#6-critérios-de-aceite)
- [ ] Responder, com evidência, as três perguntas do
      [objetivo](spec.md#1-objetivo) — durabilidade, retry inteligente,
      observabilidade
- [ ] `npm run check` (CA-15)

**Demo de 3 minutos.** Manda o payload do prompt com um SKU renomeado para
`FAIL-001-PRETO-M`, abre `localhost:8288` e mostra: o artigo integrado em 1
tentativa, o SKU irmão integrado, o SKU `FAIL-` tentando 4 vezes, o callback
disparado com **uma** falha, e o replay reexecutando **só** o passo que falhou.

---

## Sequência

```mermaid
flowchart LR
  E0[0 Fundação] --> E1[1 Domínio] --> E2[2 Ports] --> E3[3 Orquestração]
  E2 --> E4[4 Ingestão]
  E2 --> E5[5 Saída]
  E3 --> E7[7 Inngest]
  E4 --> E6[6 HTTP]
  E5 --> E6
  E5 --> E7
  E6 --> E8[8 Composition] --> E9[9 Docker] --> E10[10 Ponta] --> E11[11 Docs] --> E12[12 Aceite]
  E7 --> E8
```

Etapas 3, 4 e 5 são independentes depois da 2. A etapa 3 é a que carrega o valor
da POC: se ela passa, o resto é transporte.

Na execução a etapa **7 veio antes da 6** — o `server.ts` precisa do tipo
`InngestDependencies` para declarar o que recebe.

---

## Desvios

Três coisas que o plano não previu e o código teve de resolver. Nenhuma mudou
escopo; todas estão comentadas no ponto de uso.

### 1. `Type.Ref` apaga o tipo do body

`@fastify/type-provider-typebox@6` reexporta **`typebox` (v1)** enquanto o repo usa
**`@sinclair/typebox` (0.34)**. Os dois casam estruturalmente para schema comum,
mas não para `TRef`: o `Static` do provider resolve referência como `unknown`.

Na direção da resposta isso passa silencioso (`unknown` aceita qualquer coisa — é o
`{ data: unknown }` do exemplo no README). Na direção do body seria pior:
`req.body.payload` viraria `unknown[]` e o contrato deixaria de ser verificado
justamente na entrada, que é onde chega dado de terceiro.

`Type.Unsafe<T>(Type.Ref(X))` também não resolve — o `TUnsafe` de 0.34 é opaco para
o provider. **Solução:** schemas de item inlinados, `$id` só nos de topo. Custa um
OpenAPI menos normalizado.

### 2. O ajv coage `null` para `''`

Com `coerceTypes` (default do Fastify), um `anyOf: [string, null]` tenta o primeiro
ramo e converte `null` em `''` — apagando a diferença entre `Desativacao: null` e
campo ausente, e entre preço de SKU e preço de artigo (`Sku: null`).

**Solução:** `coerceTypes: false` em `server.ts`. Efeito colateral bem-vindo:
`"79.90"` deixa de passar como número, então bug de serialização do cliente vira
400 na borda em vez de dado torto no core.

### 3. O `InngestTestEngine` não modela retentativa

Retentativa é do servidor, não do SDK: no engine, um passo que rejeita encerra a run
ali (`// Any error halts execution until retries are modelled`). Mock de passo com
handler que lança também não produz falha de passo.

**Solução:** repartir a cobertura por nível — o engine verifica trigger, ids de
passo e memoização; a orquestração pós-falha fica no teste unitário do use case (com
`createStepRunnerSpy`), a recuperação do código serializado em
`step-runner.test.ts`, e o retry real no roteiro de [demo.md](demo.md) (CA-04).

### Bugs pré-existentes do template, corrigidos de passagem

- `Dockerfile` não copiava `tsconfig.build.json`, que é o que `npm run build` usa.
- `npm ci --omit=dev` executava `prepare` → `husky install`, ausente no estágio de
  runtime: build da imagem falhava com exit 127. Resolvido com `--ignore-scripts`.
- `README` apontava para `docker/docker-compose.yml`; o arquivo está na raiz.
