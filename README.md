# POC — Workflow de integração com Inngest

Integração de artigos/SKUs e tabelas de preço orquestrada com **Inngest**, sobre
uma base **Fastify + TypeScript + Clean Architecture**.

A POC existe para responder três perguntas, com código rodando:

1. **Durabilidade** — quando o 3º SKU de um lote falha, o replay reintegra só
   aquele SKU?
2. **Retry inteligente** — erro de payload não gasta tentativa; core fora do ar
   gasta e recupera sozinho?
3. **Observabilidade** — dá para ver cada artigo e cada SKU como um passo, com
   entrada, saída e número de tentativas?

Requisitos, decisões e roteiro de aceite estão em
[specs/001-integracao-produtos-precos/](specs/001-integracao-produtos-precos/).

## 🚀 Stack

| | |
|---|---|
| **Node.js** 22 · **TypeScript** 6 | runtime e tipos |
| **Fastify** 5 | adaptador HTTP, com OpenAPI gerado do TypeBox |
| **Inngest** 4 | motor de workflow durável, self-hosted no Docker |
| **Postgres** 17 | provisionado para os próximos workflows |
| **TSyringe** | DI sem decorators, wiring explícito |
| **Pino** · **Vitest** | log estruturado e testes |

## ⚡ Quick start

```bash
docker compose up -d --build
```

| | |
|---|---|
| API + OpenAPI | http://localhost:3000/docs |
| Painel do Inngest | http://localhost:8288 |
| Core falso (auditoria) | http://localhost:8080/_requests |
| Callbacks recebidos | http://localhost:8081/_callbacks |

Um comando, nenhum passo manual: o servidor do Inngest descobre as funções do app
sozinho. Abra `/docs` e clique em **Try it out** — o exemplo publicado é uma
requisição válida e a run passa verde.

Sobe cinco serviços, sendo dois deles os lados falsos da integração:

| | Papel | Como ajuda |
|---|---|---|
| `core-mock` | **destino** da integração | responde os três `/api/IntegracaoProduto/*` e **falha sob demanda** por prefixo de chave (`FAIL-` → 500, `REJECT-` → 422, `THROTTLE-` → 429), tornando os cenários de retry reproduzíveis |
| `callback-mock` | **cliente** que originou o payload | recebe o callback de erro, **confere o corpo contra o contrato** e expõe o veredito em `contratoOk`; `/callback-fail` e `/callback-reject` exercitam a exaustão de retentativas |

Serviços separados porque são papéis opostos — juntos, davam a impressão de que o
core recebe o callback do cliente.

Demonstração de 3 minutos, com os `curl` prontos:
[specs/001-.../demo.md](specs/001-integracao-produtos-precos/demo.md).

### Desenvolvimento local

```bash
cp .env.example .env
npm install
docker compose up -d postgres inngest core-mock callback-mock
npm run dev
```

## 🔗 Endpoints

```bash
POST /integracoes/produtos   # artigos + SKUs aninhados   -> 202 { requestId, eventId, artigos, skus }
POST /integracoes/precos     # tabela de preços           -> 202 { requestId, eventId, precos }

GET  /health                 # liveness  — não toca em dependência
GET  /health/ready           # readiness — 200 | 503 com o ping do Postgres
GET  /docs                   # OpenAPI

GET|POST|PUT /api/inngest    # canal do motor de workflow (fora do contrato público)
```

Contrato completo, com exemplos:
[contracts/http-api.md](specs/001-integracao-produtos-precos/contracts/http-api.md).

O envelope é o payload que o cliente já produz, com dois metadados em volta:

```jsonc
{
  "requestId": "opcional — chave de idempotência (24h); gerado se ausente",
  "callbackUrl": "https://cliente.exemplo.com/hooks/integracao",
  "payload": [ /* o array do sistema cliente, sem alteração */ ]
}
```

`202` e não `200`: quando a resposta sai, nada foi integrado ainda.

> **Sobre o `requestId`.** Reenviar o mesmo valor dentro de 24h devolve `202` mas
> **não** reprocessa o lote — é o que torna seguro o retry de um POST que deu
> timeout. No painel do Inngest o evento duplicado aparece com
> *Functions triggered: —*; isso é a deduplicação, não falha de trigger. Se você
> omitir o campo, cada envio é uma integração nova.

## 🔄 Como o workflow funciona

```mermaid
flowchart LR
  Cliente -->|POST /integracoes/produtos| HTTP[presentation/http]
  HTTP -->|IntegrationQueue| Inngest[(Inngest<br/>docker)]
  Inngest -->|POST /api/inngest| WF[presentation/inngest]
  WF -->|IntegrarProdutosUseCase| UC[application]
  UC -->|StepRunner| WF
  UC -->|CoreProdutoGateway| Core[core-mock / core real]
  UC -->|ClientCallbackGateway| CB[callback-mock / cliente real]
```

Duas travessias, não uma: a requisição HTTP só **publica**. Quem executa é o
Inngest, chamando de volta o mesmo processo. É isso que faz o lote sobreviver a um
restart do container — e é a diferença entre um workflow durável e um laço com
passos bonitos.

### Um passo por artigo, um por SKU

```
validar-payload
artigo:SKU-001                       -> POST /api/IntegracaoProduto/Artigo
  sku:SKU-001:SKU-001-PRETO-M        -> POST /api/IntegracaoProduto/SKU
  sku:SKU-001:SKU-001-PRETO-G
artigo:SKU-002
  sku:SKU-002:SKU-002-UNICO
callback-falhas                      -> só se houve falha
```

Cada passo tem **contador de retentativa próprio** e é **memoizado**: no replay, o
que já deu certo volta do estado gravado em vez de bater no core outra vez. Os ids
vêm de chave de negócio, nunca de índice de array ou timestamp — id instável
reexecuta o passo e repete o efeito.

### Política de erro

| Situação | Comportamento |
|---|---|
| Payload viola invariante de domínio | não-retentável, **zero** chamada ao core, callback com a lista completa |
| Core responde 5xx / timeout / conexão recusada | retentável (`CORE_INDISPONIVEL`) — 4 tentativas por passo |
| Core responde 4xx | não-retentável (`CORE_REJEITOU_INTEGRACAO`), 1 tentativa: o payload não melhora sozinho |
| Core responde 429 com `Retry-After` | respeita o intervalo informado |
| Callback do cliente falha | mesma política, mas com código próprio (`CALLBACK_INDISPONIVEL` / `CALLBACK_REJEITADO`) — reportar como `CORE_*` mandaria o plantão investigar um core saudável |
| Artigo falha | seus SKUs **não** são enviados (entram no relatório como `ARTIGO_PAI_FALHOU`); o próximo artigo segue |
| SKU falha | o laço continua; falha vai para o relatório |
| Fim com qualquer falha | **um** callback no `callbackUrl`, com todas elas |

Integração em lote em que um item ruim bloqueia 499 bons é pior do que integração
parcial reportada com precisão. A exceção é a validação, que falha inteira.

## 📁 Estrutura

> Trabalhando neste repo com um agente de código? As regras operacionais estão em
> [CLAUDE.md](CLAUDE.md).

Clean Architecture / ports & adapters. As pastas indicam **distância do domínio**,
não tipo técnico:

```
src/
├── domain/                    # camada mais interna — zero framework
│   ├── entities/              #   Artigo, Sku, Preco, IntegracaoResultado
│   ├── errors/                #   erros de domínio, sem statusCode
│   └── validation/            #   verificações de campo compartilhadas
├── application/               # casos de uso
│   ├── ports/                 #   StepRunner, gateways do core, callback, fila
│   └── use-cases/             #   orquestração e ingestão
├── infrastructure/            # adaptadores de saída (driven)
│   ├── http/                  #   core.gateway, callback, mappers
│   ├── persistence/           #   pool do Postgres
│   └── logging/
├── presentation/              # adaptadores de entrada (driving)
│   ├── http/                  #   controllers, rotas, schemas, presenters
│   └── inngest/               #   funções de workflow, eventos, StepRunner
├── main/                      # composition root
└── test/                      # dublês e os payloads do prompt como fixture
docker/
├── core-mock/                 # destino falso da integração, zero dependência
├── callback-mock/             # cliente falso: recebe e confere o callback
└── postgres/init/
specs/                         # SDD: requisitos, plano, tarefas, contratos
```

**Regra de dependência** — só aponta para dentro:

```
presentation ─┐
              ├─> application ──> domain
infrastructure┘
```

Só `main/` importa de todas as camadas. A regra **é verificada no lint**
(`no-restricted-imports` por camada em [eslint.config.mjs](eslint.config.mjs)):
`domain` importando `pino`, ou `application` importando `inngest`, quebra o
`npm run lint` — e portanto o pre-commit e o CI.

### A orquestração não conhece o Inngest

`step.run` é do Inngest, e `application/` não importa framework. Em vez de subir a
orquestração para o adaptador, a capacidade desce como port:

```ts
// application/ports/step-runner.ts
export interface StepRunner {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
  tryRun<T>(id: string, fn: () => Promise<T>): Promise<StepOutcome<T>>
}
```

O use case recebe o runner no `execute()` — é capacidade de escopo da **run**, não
do grafo — e orquestra; `presentation/inngest/step-runner.ts` implementa sobre
`step.run`. Consequência prática: "artigo antes do SKU", "SKU órfão não roda" e
"callback só se houve falha" são testáveis com um fake de três linhas, e
`presentation/inngest/` continua sendo uma pasta removível.

O raciocínio completo, com as alternativas rejeitadas, está nas
[ADRs](specs/001-integracao-produtos-precos/plan.md#3-decisões).

## ⚙️ Variáveis de ambiente

`cp .env.example .env`. As obrigatórias são `CORE_BASE_URL`, `CORE_API_KEY` e
`DATABASE_URL` — ausência derruba o processo no boot, com o nome da variável na
mensagem, em vez de virar `undefined` na primeira chamada ao core.

| | |
|---|---|
| `PORT`, `HOST`, `NODE_ENV`, `LOG_LEVEL` | servidor |
| `INNGEST_DEV`, `INNGEST_BASE_URL`, `INNGEST_SERVE_PATH`, `INNGEST_APP_ID` | motor |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | só com `INNGEST_DEV=0` |
| `CORE_BASE_URL`, `CORE_API_KEY`, `CORE_TIMEOUT_MS` | core |
| `CALLBACK_TIMEOUT_MS` | callback (a URL vem no envelope) |
| `DATABASE_URL` | Postgres |

Apontar para o core real não exige alteração de código:

```bash
CORE_BASE_URL=https://core.exemplo.com CORE_API_KEY=chave docker compose up -d app
```

## 📝 Scripts

| Script | Descrição |
|--------|-----------|
| `npm run dev` | servidor em modo watch |
| `npm run build` | compila para `dist/` (sem os testes) |
| `npm run typecheck` | checa tipos de todo o `src/`, testes inclusos |
| `npm run lint` / `lint:fix` | ESLint, com a regra de camadas |
| `npm test` / `test:watch` | suíte Vitest |
| `npm run test:coverage` | cobertura (thresholds no `vitest.config.ts`) |
| `npm run check` | typecheck + lint + test (usado no pre-commit) |

## 🧪 Testes

Testes ao lado do código (`*.test.ts`), em quatro níveis:

- **Domínio** — uma invariante por caso, com os payloads do prompt como fixture.
  O "Produto Mínimo" é o que prova que campo opcional é de fato opcional.
- **Use case** — injeção manual, sem container e sem framework. Assertar "artigo
  antes do SKU" é comparar um array de strings do `StepRunnerSpy`.
- **Adaptador** — `fetch` dublado: cada linha da tabela status → erro de domínio,
  timeout, `Retry-After`, e a garantia de que a API key não aparece em log.
- **Workflow** — `InngestTestEngine` executa a função de verdade, verificando
  trigger, ids de passo e memoização. O que o engine não modela (retentativa é do
  servidor) fica no nível do use case e no roteiro de demo.

```bash
npm run check          # 459 testes
npm run test:coverage  # ~99% linhas
```

## 🔒 Contrato verificado em compilação

Os schemas são TypeBox e alimentam o type provider do Fastify, então schema e
tipo são definidos uma vez só. E o tipo derivado do schema é o que o use case
recebe:

```ts
// integracao.controller.ts — se o schema HTTP e a factory de domínio divergirem,
// esta chamada deixa de compilar
await this.enfileirarProdutos.execute({ artigos: body.payload })
```

Duas armadilhas encontradas aqui, ambas documentadas no código:

- `@fastify/type-provider-typebox@6` reexporta `typebox` (v1) enquanto o repo usa
  `@sinclair/typebox` (0.34). Eles casam estruturalmente, **menos** para
  `Type.Ref`: o body chegaria como `unknown[]` e o contrato deixaria de ser
  verificado justamente na entrada.
- O ajv do Fastify coage tipos por default e converte `null` em `''` num
  `anyOf`, apagando a diferença entre `Sku: null` (preço do artigo) e um SKU.
  Daí `coerceTypes: false`.

## 🗄️ Sobre o Postgres

Sobe provisionado e **não é usado** por nenhum dos dois workflows desta fase — ele
atende os workflows seguintes. O único uso hoje é um `SELECT 1` atrás de um port,
consumido pelo `/health/ready`: mantém credencial, rede e DNS verificados em vez
de descobrir na primeira migration que o `DATABASE_URL` estava errado desde o
começo.

Sem migrations, sem ORM, sem repositório. Escolher Drizzle, Kysely ou Prisma é
decisão do próximo workflow, tomada com um caso de uso concreto na mão.

## 📌 Notas

- O compose usa `inngest dev`, cujo histórico é efêmero. A variante self-hosted
  durável (`inngest start` + `INNGEST_POSTGRES_URI`) está pronta e comentada no
  [docker-compose.yml](docker-compose.yml).
- O formato de corpo das três rotas do core é **presumido** (premissas P-01 a P-03
  da [spec](specs/001-integracao-produtos-precos/spec.md#8-premissas)); o core
  falso implementa a presunção. Confirmar antes do go-live.
- Sem autenticação nos endpoints de ingestão — fora de escopo desta fase.
- O domínio `Product` do template segue no repo como referência viva do padrão.

## 📄 Licença

ISC
