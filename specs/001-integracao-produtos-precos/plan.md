# Plan 001 — Desenho técnico

Como a [spec.md](spec.md) será implementada. Decisões com alternativa real estão
como ADR, com o custo de reverter. Etapas em [tasks.md](tasks.md).

**Base verificada** — Inngest TypeScript SDK **v4** (`inngest@4.16.0`, Node ≥ 20).
v4 mudou o que importa aqui: triggers foram para dentro da config do
`createFunction`, `EventSchemas` no cliente deu lugar a `eventType()`, opções de
`serve()` (signing key, base URL) migraram para o construtor do cliente, e o modo
default passou a ser *cloud* — dev exige `isDev`/`INNGEST_DEV=1`. Código escrito
a partir de exemplos v3 não compila.

---

## 1. Visão

```mermaid
flowchart LR
  Cliente -->|POST /integracoes/produtos| HTTP[presentation/http]
  HTTP -->|EnfileirarIntegracaoProdutos| Q[(IntegrationQueue)]
  Q -->|inngest.send| Inngest[(Inngest<br/>docker)]
  Inngest -->|POST /api/inngest| WF[presentation/inngest<br/>workflow function]
  WF -->|IntegrarProdutosUseCase| UC[application]
  UC -->|StepRunner| WF
  UC -->|CoreProdutoGateway| Core[core-mock / core real]
  UC -->|ClientCallbackGateway| CB[callback-mock / cliente real]
```

Duas travessias, não uma: a requisição HTTP só **publica**. Quem executa é o
Inngest, chamando de volta o `/api/inngest` do mesmo processo. É isso que faz o
lote sobreviver a restart do container — e é a diferença entre um workflow durável
e um `setTimeout` com passos bonitos.

## 2. Fluxo do UC-01

```mermaid
sequenceDiagram
  participant I as Inngest
  participant F as function integracao-produtos
  participant U as IntegrarProdutosUseCase
  participant C as core

  I->>F: run (event.data)
  F->>U: execute(input, steps)
  U->>I: step.run("validar-payload")
  Note over U,I: falha aqui = NonRetriableError,<br/>zero chamadas ao core
  loop cada artigo
    U->>I: step.run("artigo:SKU-001")
    I->>C: POST /Artigo
    alt artigo falhou
      Note over U: SKUs marcados ARTIGO_PAI_FALHOU,<br/>segue para o próximo artigo
    else artigo ok
      loop cada SKU
        U->>I: step.run("sku:SKU-001:SKU-001-PRETO-M")
        I->>C: POST /SKU
      end
    end
  end
  opt houve falha
    U->>I: step.run("callback-falhas")
  end
  U-->>F: IntegracaoResultado
```

## 3. Decisões

### ADR-001 — Orquestração no use case, durabilidade como port

**Contexto.** RF-13 exige um passo por artigo e por SKU. `step.run` vem do
Inngest, e `application/` não pode importar framework (RNF-01). Ou a orquestração
sobe para o adapter, ou a capacidade de "executar de forma durável" desce como
port.

**Decisão.** Port `StepRunner` em `application/ports/step-runner.ts`. O use case
recebe o runner no `execute()` e orquestra; `presentation/inngest/step-runner.ts`
implementa sobre `step.run`.

```ts
// application/ports/step-runner.ts
export interface StepFailure {
  readonly code: string
  readonly mensagem: string
}

export type StepOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: StepFailure }

export interface StepRunner {
  /** Passo cuja falha aborta o fluxo. */
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
  /** Passo cuja falha é dado de negócio: devolve falha em vez de lançar. */
  tryRun<T>(id: string, fn: () => Promise<T>): Promise<StepOutcome<T>>
}
```

`steps` chega como 2º parâmetro do `execute()`, não pelo construtor: é capacidade
de **escopo da run**, não do grafo. O construtor recebe o que vive tanto quanto o
processo (gateways, logger); o `execute()` recebe o que vive tanto quanto a
execução.

**Consequências.** A regra "artigo antes do SKU", "SKU não roda se o pai falhou",
"callback só se houve falha" fica em `application/`, testável com um fake de três
linhas que executa `fn()` na hora. O adapter Inngest fica com id de passo, retry e
serialização — nada de negócio.

**Alternativa rejeitada.** Orquestrar dentro do `createFunction`. Menos indireção,
mas põe regra de negócio no adapter, exige `@inngest/test` para testar a ordem dos
passos, e torna `presentation/inngest/` não-removível — o oposto do que o
[README](../../README.md#-estrutura-do-projeto) promete.

**Custo de reverter.** Baixo. Inlinar o corpo do use case no handler.

---

### ADR-002 — Todo o código Inngest em `presentation/inngest/` ✅ *aprovado em 2026-08-07*

**Contexto.** O Inngest é bidirecional: `serve()` + funções são entrada (driving),
`send()` é saída (driven), e os dois compartilham o mesmo cliente e as mesmas
definições de `eventType`. O lint proíbe `presentation → infrastructure` **e**
`infrastructure → presentation`. Logo, cliente e eventos não podem ser vistos
pelas duas metades se elas morarem em camadas diferentes.

**Decisão.** Um diretório só: `presentation/inngest/`, contendo funções, cliente,
eventos, `StepRunner` e o adapter de `IntegrationQueue` — inclusive a metade de
saída.

**Racional.** A fronteira relevante é *o Inngest*, não a direção da seta.
Precedente no próprio repo: `presentation/http/schemas/` são contratos de borda e
moram em presentation; `eventType` é a mesma categoria de coisa. Alternativa
"correta" pelo rótulo exigiria o composition root injetar definições de evento
dentro dos builders de função — ceremônia que não compra garantia nenhuma.

**Trade-off assumido.** `IntegrationQueue` é port de saída com adapter em
`presentation/`, contrariando a leitura estrita de "infrastructure = adaptadores
de saída" do [CLAUDE.md](../../CLAUDE.md).

**Alternativa.** Tudo em `infrastructure/inngest/` (lint permite
`infrastructure → application`, então as funções alcançam os use cases). Custo:
contraria o README, que manda adaptador de entrada novo ir para
`presentation/<nome>/`.

**Custo de reverter.** Baixo — mover um diretório e ajustar imports; nenhuma
assinatura muda. Mas é decisão de arquitetura e o repo tem opinião forte, então
**vale confirmar antes.**

---

### ADR-003 — Propagar código de erro pela fronteira de serialização do passo

**Contexto.** Um passo que esgota as retentativas é registrado no servidor do
Inngest e reaparece numa requisição posterior como `StepError` — só `name`,
`message` e `stack` sobrevivem. A instância de `DomainError` e o campo `code` se
perdem. Mas o callback (RF-21) precisa do `code` de cada falha.

**Decisão.** Codificar o código na mensagem, `<CODE>: <mensagem>`, num codec
isolado em `presentation/inngest/failure-codec.ts`:

```ts
encode({ code: 'CORE_INDISPONIVEL', mensagem: '500 …' })
// -> "CORE_INDISPONIVEL: 500 …"
decode(err)  // valida contra o conjunto de códigos conhecidos
// -> { code: 'CORE_INDISPONIVEL', mensagem: '500 …' }
```

Código desconhecido ou mensagem sem prefixo cai em
`{ code: 'ERRO_DESCONHECIDO', mensagem: <original> }` — nunca lança, senão um erro
inesperado derruba o relatório de erros.

**Racional.** É o único canal que atravessa a fronteira, e sai legível na UI do
Inngest — que é onde a POC vai ser demonstrada. `JSON.stringify` no message seria
mais estruturado e ilegível no lugar que mais importa.

**Trade-off.** Acoplamento a formato de string, contido em um arquivo com teste de
round-trip.

**Alternativa rejeitada.** Não lançar em falha de integração e devolver resultado
discriminado do passo — preserva o `code`, mas mata o retry, que é o motivo de
usar Inngest.

---

### ADR-004 — `staticSchema<T>()` em vez de Zod nos eventos

TypeBox já é a validação de runtime na borda HTTP. Adicionar Zod criaria uma
segunda definição do mesmo contrato. `eventType` com `staticSchema<T>()` dá
tipagem de compilação sem dependência nova; as regras de negócio ficam nas
factories de domínio, executadas no passo `validar-payload`. Detalhes e
consequência assumida em [contracts/events.md](contracts/events.md#tipagem-staticschema-não-zod).

**Custo de reverter.** Trivial — trocar `staticSchema<T>()` por um schema Zod.

---

### ADR-005 — `inngest dev` no compose, `inngest start` documentado

> ⚠️ **Superseded pela [ADR-018](../003-motor-duravel/plan.md#adr-018--inngest-start-como-único-modo)
> (spec 003), em 2026-08-13.** O compose hoje sobe `inngest start` com Postgres e
> Redis dedicados, e **RF-25 foi revogado**. O texto abaixo fica como registro do
> que era verdade nesta fase, e continua correto para ela: o fato que mudou foi a
> spec 002 introduzir runs que ficam **suspensas por minutos**, e nesse intervalo
> o motor passa a ser o único lugar onde o estado da venda existe.

**Decisão.** O compose sobe `inngest dev -u http://app:3000/api/inngest`. O app
usa `INNGEST_DEV=1` e `INNGEST_BASE_URL=http://inngest:8288`.

**Racional.** É a configuração da documentação oficial: auto-sincroniza o app,
não exige signing key, e entrega a UI em `localhost:8288` — que é onde CA-01 e
CA-04 são demonstrados. RF-25 pede "um comando, sem passo manual".

**Consequência.** Estado das runs é efêmero: reiniciar o container do Inngest
perde o histórico. Para durabilidade real, `inngest start` com
`INNGEST_POSTGRES_URI` — fica no compose como bloco comentado com as env vars
prontas (`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` via `openssl rand -hex 32`,
`INNGEST_DEV=0`). Declarado fora de escopo na [spec.md](spec.md#7-fora-de-escopo).

---

### ADR-006 — Postgres provisionado, sem uso funcional nesta fase

O usuário definiu que o banco atende workflows futuros, não previstos agora
(RF-28). Nenhum dos dois workflows lê ou escreve nele.

Sobe no compose com um `Pool` do `pg`, exposto por um port `DatabaseProbe` que só
faz `SELECT 1`, consumido pelo `GET /health/ready`. Isso mantém o encanamento
verificado — credencial, rede, DNS do compose — em vez de descobrir na primeira
migration que o `DATABASE_URL` estava errado desde o começo.

O que **não** entra: migrations, tabelas de run, ORM, repositórios. Escolher
Drizzle/Kysely/Prisma é decisão do próximo workflow, tomada com um caso de uso
concreto na mão.

---

### ADR-007 — Continua no erro, com callback agregado

Falha de artigo aborta os SKUs **daquele** artigo (RF-11) e segue para o próximo;
falha de SKU segue para o próximo SKU (RF-12). Um único callback ao final, com
todas as falhas (RF-21).

Integração em lote em que um item ruim bloqueia 499 bons é pior do que integração
parcial reportada com precisão. Os SKUs do artigo que falhou entram no relatório
como `ARTIGO_PAI_FALHOU`, para o cliente não achar que o core os rejeitou.

Validação é a exceção: falha **inteira**, sem chamar o core (RF-08). Payload que
não passa nas invariantes é erro de cadastro, e integrar metade dele produz um
estado que ninguém pediu.

---

### ADR-008 — Factory de domínio como validador e mapper

`createArtigo` recebe o shape do fio (`PascalCase`) e devolve a entidade
(`camelCase`). Um único lugar puro sabe traduzir e validar, sem camada de mapper
de entrada.

O passo `validar-payload` **devolve as entidades validadas**, que atravessam a
serialização do passo. O template já foi desenhado para isso — o comentário de
[product.ts](../../src/domain/entities/product.ts) diz, textualmente, que
entidades são dado plano justamente porque atravessam "step de workflow durável".
Nenhuma entidade tem `Date` ou método; o round-trip JSON é identidade, exceto por
perder o `Object.freeze` (que é garantia de compilação, não de runtime).

**Trade-off.** Lote grande engorda o estado do passo. Para a POC é irrelevante; se
virar produção com lotes de milhares de itens, a saída é fan-out por evento em vez
de laço num passo só.

---

### ADR-009 — Os dois lados falsos da integração, em serviços separados

`docker/core-mock/` e `docker/callback-mock/`, ambos `node:http`, zero
dependências, **fora de `src/`** — não são aplicação, não contam na cobertura, não
passam pelo lint de camadas.

**Separados porque são papéis opostos.** O core é o **destino** da integração; o
callback volta para quem **originou** o payload. Começaram no mesmo serviço, e o
resultado era uma demo em que o core recebia o callback do cliente — confuso de
explicar e errado como modelo do que está sendo simulado.

| | Papel | O que habilita |
|---|---|---|
| `core-mock` | destino | falha determinística por prefixo de chave (`FAIL-`, `REJECT-`, `THROTTLE-`) — CA-04, CA-06, CA-07 reproduzíveis sem tocar em código |
| `callback-mock` | cliente | recebe o relatório, **confere contra o contrato** (`contratoOk`), e oferece `/callback-fail` (500) e `/callback-reject` (400) para CA-11 |

Contratos em [core-api.md](contracts/core-api.md#core-mock) e
[callback.md](contracts/callback.md#cliente-falso-callback-mock).

A verificação de contrato no `callback-mock` é o que faz ele valer mais do que um
balde: valida o relatório da perspectiva de quem consome, então um campo renomeado
no presenter aparece como `contratoOk: false` em vez de passar batido.

---

## 4. Estrutura de arquivos

`+` novo, `~` alterado. Nada é removido.

```
src/
├── domain/
│   ├── entities/
│   │   + artigo.ts                    Artigo, CreateArtigoInput, createArtigo
│   │   + sku.ts                       Sku, CreateSkuInput, createSku
│   │   + preco.ts                     Preco, CreatePrecoInput, createPreco
│   │   + integracao-resultado.ts      FalhaIntegracao, IntegracaoResultado, agregação
│   │     product.ts                   intacto
│   └── errors/
│       ~ domain.errors.ts             + 7 erros (sem statusCode, como manda o CLAUDE.md)
├── application/
│   ├── ports/
│   │   + step-runner.ts               run / tryRun            ← ADR-001
│   │   + integration-queue.ts         enfileirarProdutos / enfileirarPrecos
│   │   + core-produto.gateway.ts      integrarArtigo / integrarSku
│   │   + core-preco.gateway.ts        integrarPreco
│   │   + client-callback.gateway.ts   notificarFalhas
│   │   + database-probe.ts            ping
│   └── use-cases/
│       + enfileirar-integracao-produtos.usecase.ts
│       + enfileirar-integracao-precos.usecase.ts
│       + integrar-produtos.usecase.ts     orquestração UC-01
│       + integrar-precos.usecase.ts       orquestração UC-02
│       + verificar-prontidao.usecase.ts
├── infrastructure/
│   ├── http/
│   │   + fetch-json.ts                timeout + status → erro de domínio
│   │   + core.gateway.ts              implementa os dois ports do core
│   │   + client-callback.gateway.ts
│   │   + mappers/core-request.mapper.ts   entidade → corpo do core
│   └── persistence/
│       + postgres.pool.ts             Pool do pg + DatabaseProbe
├── presentation/
│   ├── http/
│   │   + schemas/integracao.schemas.ts
│   │   + controllers/integracao.controller.ts
│   │   + controllers/health.controller.ts
│   │   + presenters/integracao.presenter.ts
│   │   + routes/integracao.routes.ts
│   │   ~ routes/health.routes.ts      + /health/ready
│   │   ~ error-mapper.ts             + códigos novos em STATUS_BY_DOMAIN_CODE
│   │   ~ server.ts                   + AppDependencies, + serve() do Inngest
│   └── inngest/                       ← ADR-002
│       + client.ts                    createInngestClient(config)
│       + events.ts                    eventType + staticSchema
│       + failure-codec.ts             code ⇄ message           ← ADR-003
│       + error-mapper.ts              DomainError → NonRetriable / RetryAfter
│       + step-runner.ts               StepRunner sobre step.run
│       + integration-queue.adapter.ts inngest.send
│       + functions/integracao-produtos.function.ts
│       + functions/integracao-precos.function.ts
│       + functions/index.ts           buildInngestFunctions(deps)
├── main/
│   │   + config.ts                    env → AppConfig validado
│   │   ~ container.ts, ~ tokens.ts, ~ main.ts
└── test/
    ~ fakes.ts                         + FakeStepRunner e dublês dos gateways

docker/
  + core-mock/{Dockerfile,server.mjs}      destino falso da integração
  + callback-mock/{Dockerfile,server.mjs}  cliente falso, com check de contrato
  + postgres/init/01-databases.sql
~ docker-compose.yml                   app, inngest, postgres, core-mock, callback-mock
~ .env.example, ~ eslint.config.mjs, ~ package.json, ~ README.md
```

## 5. Composição

`main/container.ts` continua o único lugar que conhece implementação. O que muda é
que ele agora monta um grafo com dois adaptadores de entrada.

```ts
const config = loadConfig()                                 // main/config.ts
const inngestClient = createInngestClient(config.inngest)    // presentation/inngest

c.register(CORE_GATEWAY,  { useFactory: … new CoreHttpGateway(config.core, logger) })
c.register(CALLBACK_GATEWAY, { useFactory: … new ClientCallbackHttpGateway(config.callback, logger) })
c.register(DATABASE_PROBE, { useFactory: … createPostgresProbe(config.database) })
c.register(INTEGRATION_QUEUE, { useFactory: … new InngestIntegrationQueue(inngestClient) })

c.register(INTEGRAR_PRODUTOS, { useFactory: dc =>
  new IntegrarProdutosUseCase(dc.resolve(CORE_GATEWAY), dc.resolve(CALLBACK_GATEWAY), dc.resolve(LOGGER)) })
// … demais use cases

return {
  logger, listProducts, getProduct,                         // template
  enfileirarProdutos, enfileirarPrecos, verificarProntidao,  // HTTP
  inngest: {
    client: inngestClient,
    functions: buildInngestFunctions({
      client: inngestClient,
      integrarProdutos: c.resolve(INTEGRAR_PRODUTOS),
      integrarPrecos:   c.resolve(INTEGRAR_PRECOS),
      logger,
    }),
  },
}
```

`server.ts` registra o handler, sem saber de onde vieram cliente e funções:

```ts
app.route({
  method: ['GET', 'POST', 'PUT'],
  url: config.inngest.servePath,     // default /api/inngest
  handler: serve({ client: deps.inngest.client, functions: deps.inngest.functions }),
})
```

Rota explícita em vez do `fastifyPlugin`: a URL fica visível ao lado das outras
rotas, e é o próprio caminho que o compose passa no `-u`. Em v4, `signingKey`,
`baseUrl` e `logger` são opções do **cliente**, não do `serve()`.

## 6. Dependências novas

| Pacote | Onde | Por quê |
|---|---|---|
| `inngest@^4.16.0` | prod | SDK. `inngest/fastify` já vem no exports map; `fastify` é peer opcional, já presente. |
| `pg@^8` | prod | Pool do Postgres (ADR-006). Driver puro, sem ORM. |
| `@types/pg` | dev | Tipos. |
| `@inngest/test` | dev | `InngestTestEngine`: executa a função sem servidor, permite mock de passo e espiona `ctx.step.run`. Exige `inngest ≥ 4`. |

Zero mudança de tooling: sem decorators, sem `emitDecoratorMetadata`, sem
transformador no Vitest.

## 7. Configuração

`main/config.ts` lê e valida o ambiente uma vez, no boot, e falha alto se faltar
variável obrigatória. Hoje `main.ts` tem `port: 3000` no código; com Inngest, core
e banco entrando, adivinhar valor de env em runtime deixa de ser aceitável.

| Env | Default | Obrigatória |
|---|---|---|
| `PORT` | `3000` | não |
| `NODE_ENV` | `development` | não |
| `LOG_LEVEL` | `info` | não |
| `INNGEST_APP_ID` | `poc-workflow-integracao` | não |
| `INNGEST_DEV` | `1` | não |
| `INNGEST_BASE_URL` | `http://localhost:8288` | não |
| `INNGEST_SERVE_PATH` | `/api/inngest` | não |
| `INNGEST_EVENT_KEY` | — | só quando `INNGEST_DEV=0` |
| `INNGEST_SIGNING_KEY` | — | só quando `INNGEST_DEV=0` |
| `CORE_BASE_URL` | — | **sim** |
| `CORE_API_KEY` | — | **sim** |
| `CORE_TIMEOUT_MS` | `10000` | não |
| `CALLBACK_TIMEOUT_MS` | `10000` | não |
| `DATABASE_URL` | — | **sim** |

## 8. Guardas de arquitetura

`eslint.config.mjs`: `FRAMEWORKS` ganha `'inngest'`, `'inngest/*'` e `'pg'`. Sem
isso, o port `StepRunner` do ADR-001 é decorativo — nada impede alguém de importar
`step` direto no use case e a POC vira um workflow acoplado ao motor.

Regras existentes que continuam valendo, e que este desenho respeita:

| Regra | Onde é respeitada |
|---|---|
| Erro de domínio sem `statusCode` | os 7 erros novos só têm `code`; HTTP fica no `error-mapper.ts`, retry no mapper do Inngest |
| Nada de JSON Schema à mão | TypeBox em `integracao.schemas.ts`, tipos via `Static<>` |
| Controller sem `FastifyRequest`/`Reply` | `IntegracaoController` recebe o DTO e devolve o DTO |
| `container.resolve()` só em `main/` | as funções do Inngest recebem use case por parâmetro |
| Import relativo com `.js` | inclusive nos arquivos novos |

Um erro de domínio novo sem entrada em `STATUS_BY_DOMAIN_CODE` cai em 500 de
propósito — comportamento existente, mantido.

## 9. Testes

| Nível | Alvo | Ferramenta |
|---|---|---|
| Unitário | factories de domínio: uma invariante por caso | Vitest puro |
| Unitário | `IntegrarProdutosUseCase`: ordem artigo→SKU, aborto de SKU órfão, acúmulo de falha, callback só com falha | `FakeStepRunner` + gateways dublês |
| Unitário | `core.gateway.ts`: tabela status → erro, timeout, `Retry-After` | `fetch` stubado |
| Unitário | `failure-codec.ts`: round-trip, código desconhecido, mensagem sem prefixo | Vitest puro |
| Unitário | `core-request.mapper.ts`: `Skus` removido de `/Artigo`, `Artigo_Sku` injetado em `/SKU`, opcional ausente omitido | Vitest puro |
| Integração | `POST /integracoes/{produtos,precos}`: 202, 400, `requestId` gerado | `buildServer` + `app.inject()` |
| Integração | `/health/ready` com probe up e down | idem |
| Workflow | `integracao-produtos.function`: passos criados com os ids certos, `NonRetriableError` em payload inválido | `InngestTestEngine` |

`FakeStepRunner` é o dublê central: executa `fn()` na hora, registra os ids na
ordem em que foram chamados e permite programar falha por id. Assertar "artigo
antes do SKU" vira comparar um array de strings.

Cobertura: thresholds atuais (90/90/85/90) mantidos, sem exclusão nova além do
que já existe. `docker/` está fora de `src/`, logo fora da conta.

## 10. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Premissas P-01 a P-03 (formato do core) erradas | Retrabalho no mapper e possivelmente na granularidade do passo | Isolado em `core-request.mapper.ts` + `core.gateway.ts`; core-mock implementa a premissa; confirmar antes do go-live |
| Exemplo v3 copiado da internet | Não compila (`triggers` como 2º argumento, `EventSchemas`) | v4 fixado no `package.json`; contratos de evento documentados em [contracts/events.md](contracts/events.md) |
| `StepError` perde o `code` | Callback sem código de erro utilizável | ADR-003, com teste de round-trip |
| Id de passo instável | Passo reexecuta e reintegra item | Ids derivados de chave de negócio, tabela em [contracts/events.md](contracts/events.md#identificadores-de-passo), duplicata rejeitada por INV-A07 |
| Lote grande no estado do passo | Run pesada | Aceito nesta fase (ADR-008); saída documentada é fan-out por evento |
| Histórico efêmero do `inngest dev` | Perde runs no restart | Aceito (ADR-005); variante `inngest start` + Postgres pronta e comentada no compose |
