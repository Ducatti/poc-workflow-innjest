# POC — Workflow de integração com Inngest

Integração de catálogo e de **venda de PDV** orquestrada com **Inngest**, sobre
uma base **Fastify + TypeScript + Clean Architecture**.

São três workflows, em dois ciclos:

| Spec | Workflows | A pergunta que responde |
|---|---|---|
| [001](specs/001-integracao-produtos-precos/) | artigos/SKUs, tabelas de preço | dá para **empurrar** dados com durabilidade, retry inteligente e observabilidade? |
| [002](specs/002-integracao-venda/) | venda com emissão fiscal | dá para **esperar** um terceiro responder — sem processo ocupado, sobrevivendo a restart e sem pendurar a run para sempre? |

O segundo ciclo é o que exige um motor de workflow de verdade. Entre pedir o
documento fiscal e receber a autorização passam segundos ou minutos, e nesse
intervalo a run fica **suspensa** no servidor: nenhuma conexão aberta, nenhum
`setTimeout`, nenhum estado perdido se o container reiniciar.

As seis perguntas, com código rodando:

1. **Durabilidade** — quando o 3º SKU de um lote falha, o replay reintegra só
   aquele SKU?
2. **Retry inteligente** — erro de payload não gasta tentativa; core fora do ar
   gasta e recupera sozinho?
3. **Observabilidade** — dá para ver cada artigo e cada SKU como um passo, com
   entrada, saída e número de tentativas?
4. **Espera durável** — a run suspensa sobrevive a `docker compose restart app` e
   retoma do ponto exato?
5. **Correlação** — o retorno da venda A acorda a run de A, com dezenas de runs
   suspensas ao mesmo tempo?
6. **Contingência** — quando o retorno **não** chega, a run termina reportando a
   venda sem documento fiscal, com o estoque intacto?

## 🚀 Stack

| | |
|---|---|
| **Node.js** 22 · **TypeScript** 6 | runtime e tipos |
| **Fastify** 5 | adaptador HTTP, com OpenAPI gerado do TypeBox |
| **Inngest** 4 | motor de workflow durável, self-hosted no Docker |
| **Postgres** 17 | venda, documento fiscal e estoque — SQL puro, sem ORM |
| **TSyringe** | DI sem decorators, wiring explícito |
| **Pino** · **Vitest** | log estruturado e testes |

## ⚡ Quick start

```bash
cp .env.example .env

# gere as duas chaves do Inngest e cole no .env
openssl rand -hex 16   # → INNGEST_EVENT_KEY
openssl rand -hex 32   # → INNGEST_SIGNING_KEY

docker compose up -d --build
```

| | |
|---|---|
| API + OpenAPI | http://localhost:3000/docs |
| Painel do Inngest | http://localhost:8288 |
| Core falso (auditoria) | http://localhost:8080/_requests |
| Callbacks recebidos | http://localhost:8081/_callbacks |
| Notas emitidas | http://localhost:8082/_notas |

> **Por que o `.env` é obrigatório.** O motor roda em modo **durável**
> (`inngest start`), que assina o tráfego com o app — e chave com valor default
> seria segredo commitado num repo que serve de referência de padrão. Esquecer o
> `.env` derruba o `up` nomeando a variável, em vez de subir um motor que não
> conversa com ninguém. A decisão, com as alternativas descartadas, está na
> [ADR-018](specs/003-motor-duravel/plan.md#adr-018--inngest-start-como-único-modo).

Fora isso, nenhum passo manual: o Inngest descobre as funções do app sozinho, e o
schema do banco é aplicado no boot. Abra `/docs` e clique em **Try it out** — os
exemplos publicados são requisições válidas e as runs passam verdes.

Sobe oito serviços, sendo três deles os lados falsos da integração:

| | Papel | Como ajuda |
|---|---|---|
| `core-mock` | **destino** da integração de catálogo | responde os três `/api/IntegracaoProduto/*` e **falha sob demanda** por prefixo de chave (`FAIL-` → 500, `REJECT-` → 422, `THROTTLE-` → 429) |
| `callback-mock` | **cliente** que originou o payload | recebe o callback de erro, **confere o corpo contra o contrato** e expõe o veredito em `contratoOk` |
| `fiscal-mock` | **autorizador fiscal** | aceita a emissão com `202` e devolve o veredito **depois**, por webhook — com chave de acesso de DV válido e XML no formato real. Gatilhos: `FAIL-`, `REJECT-`, `DENEGAR-`, `SUMIR-` |

Serviços separados porque são papéis distintos — juntos, davam a impressão de que
o core recebe o callback do cliente.

Os outros dois são a persistência do **motor**, separada da aplicação
([ADR-019](specs/003-motor-duravel/plan.md#adr-019--postgres-e-redis-próprios-do-motor)):

| | Guarda |
|---|---|
| `inngest-postgres` | configuração e histórico de runs |
| `inngest-redis` | fila e estado das runs em andamento |

O motor escreve a cada passo de cada run; a aplicação faz transações de venda que
precisam de latência previsível. Compartilhar servidor faria o pico de um virar a
lentidão do outro — e um `down -v` para limpar vendas de teste apagaria junto o
histórico de execução que se estava tentando examinar.

Demonstrações com os `curl` prontos:
[demo 001](specs/001-integracao-produtos-precos/demo.md) ·
[demo 002](specs/002-integracao-venda/demo.md).

### Desenvolvimento local

```bash
cp .env.example .env          # e gere as duas chaves, como acima
npm install

# o motor precisa sincronizar com a SUA máquina, não com o container `app`
INNGEST_SDK_URL=http://host.docker.internal:3000/api/inngest \
  docker compose up -d postgres inngest inngest-postgres inngest-redis \
                       core-mock callback-mock fiscal-mock
npm run dev
```

### Quando o painel mostra zero apps

O modo silencioso de falhar deste setup: app saudável, motor saudável, e nada
acontece. É quase sempre **chave divergente** entre os dois.

```bash
docker compose logs inngest | grep -i "sign\|unauthor\|sync"
docker compose exec app printenv INNGEST_SIGNING_KEY
docker compose exec inngest printenv INNGEST_SIGNING_KEY   # têm que bater
```

Se você mexeu no `.env` com o stack de pé, `docker compose up -d` recria só o que
mudou — mas as duas pontas precisam ser recriadas juntas.

## 🔗 Endpoints

```bash
POST /integracoes/produtos            # artigos + SKUs aninhados  -> 202 { requestId, eventId, artigos, skus }
POST /integracoes/precos              # tabela de preços          -> 202 { requestId, eventId, precos }
POST /integracoes/vendas              # cupom do PDV              -> 202 { requestId, eventId, vendaId, itens }
POST /integracoes/vendas/nota-fiscal  # webhook do autorizador    -> 202 { vendaId, status, eventId }

GET  /health                 # liveness  — não toca em dependência
GET  /health/ready           # readiness — 200 | 503 com o ping do Postgres
GET  /docs                   # OpenAPI

GET|POST|PUT /api/inngest    # canal do motor de workflow (fora do contrato público)
```

Contratos completos, com exemplos:
[catálogo](specs/001-integracao-produtos-precos/contracts/http-api.md) ·
[venda](specs/002-integracao-venda/contracts/http-api.md).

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
>
> **Exceto em `/integracoes/vendas`**, onde o default é o próprio `Venda_Id`.
> Reintegrar um artigo é inofensivo; reprocessar uma venda emitiria um **segundo**
> documento fiscal e baixaria o estoque em dobro.

O envelope da venda leva um objeto, não um array — e **não tem campo de total**:
ele é derivado dos itens, e a soma dos pagamentos precisa fechar com ele.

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

### O workflow de venda espera

```
validar-venda
persistir-venda              -> Postgres: venda + itens + pagamentos (1 transação)
solicitar-nota-fiscal        -> POST /api/nfe/emitir  →  202, e só
aguardar-nota-fiscal         ⏸  run SUSPENSA até o sinal correlacionado
registrar-nota-fiscal        -> Postgres: chave de acesso, protocolo, XML
  estoque:1:SKU-001-PRETO-M  -> baixa idempotente por item
  estoque:2:SKU-002-UNICO
callback-falhas              -> só se houve falha
```

O `⏸` é a razão de este ciclo existir. Entre a solicitação e a autorização não há
processo nosso ocupado, nem conexão aberta: a run vive no servidor do Inngest e é
acordada por um evento correlacionado pelo `Venda_Id` — publicado por um webhook
HTTP comum, que o autorizador chama sem saber que existe motor de workflow do
outro lado.

```mermaid
flowchart LR
  PDV -->|POST /integracoes/vendas| HTTP[presentation/http]
  HTTP --> I[(Inngest)]
  I --> WF[integracao-venda]
  WF -->|VendaRepository| PG[(Postgres)]
  WF -->|EmissorFiscalGateway| F[fiscal-mock]
  F -.->|POST /vendas/nota-fiscal| HTTP
  HTTP -.->|sinal venda/nota.retornada| I
  I -.->|acorda a run| WF
```

A capacidade de esperar desce como método do port — `StepRunner.waitFor` — pelo
mesmo motivo que `run` e `tryRun`: `application/` não importa `inngest`, e a
orquestração precisa continuar testável com um fake de três linhas.

O prazo esgotado devolve `null`, não exceção. É o que torna a contingência um
caminho tratado (venda gravada, sem documento fiscal, **estoque intacto**) em vez
de uma run vermelha sem relatório.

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
| Venda viola invariante | não-retentável, **zero** escrita e **zero** emissão — uma venda é indivisível |
| Emissor 5xx / 4xx | `EMISSOR_INDISPONIVEL` (retenta) / `EMISSOR_REJEITOU_EMISSAO` (não) |
| Nota rejeitada pela SEFAZ | registrada com `cStat` e motivo, **zero** baixa de estoque, callback — e a run termina **verde**: rejeição é resposta, não defeito |
| Prazo da nota esgota | `NOTA_FISCAL_NAO_RETORNOU`, **zero** baixa; os itens entram no relatório como `NOTA_FISCAL_NAO_EMITIDA` |
| Item sem saldo ou sem cadastro | `ESTOQUE_INSUFICIENTE` / `SKU_SEM_ESTOQUE` — códigos distintos porque a ação corretiva é outra; o laço segue |
| Postgres fora do ar | retentável (`BANCO_INDISPONIVEL`) |
| Postgres recusa o dado (chave duplicada, FK, `NOT NULL`) | não-retentável (`BANCO_CONFLITO`): é determinístico, e reportar como indisponibilidade manda o plantão investigar um banco saudável |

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
│   ├── entities/              #   Artigo, Sku, Preco, Venda, NotaFiscal, Estoque
│   ├── errors/                #   erros de domínio, sem statusCode
│   └── validation/            #   campos compartilhados e aritmética de dinheiro
├── application/               # casos de uso
│   ├── ports/                 #   StepRunner, gateways, repositórios, fila
│   └── use-cases/             #   orquestração e ingestão
├── infrastructure/            # adaptadores de saída (driven)
│   ├── http/                  #   core, callback, emissor fiscal, mappers
│   ├── persistence/           #   pool + schema + repositórios (SQL puro)
│   └── logging/               #   pino + o formato de linha da aplicação
├── presentation/              # adaptadores de entrada (driving)
│   ├── http/                  #   controllers, rotas, schemas, presenters
│   └── inngest/               #   funções de workflow, eventos, StepRunner
├── main/                      # composition root
└── test/                      # dublês e os payloads do prompt como fixture
docker/
├── core-mock/                 # destino falso da integração, zero dependência
├── callback-mock/             # cliente falso: recebe e confere o callback
├── fiscal-mock/               # autorizador falso: aceita, e devolve por webhook
└── mock-log.mjs               # formato de log dos três, igual ao do app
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
  /** `null` quando o prazo esgota — contingência é caminho, não exceção. */
  waitFor<T>(id: string, espera: EsperaExterna): Promise<T | null>
}
```

O use case recebe o runner no `execute()` — é capacidade de escopo da **run**, não
do grafo — e orquestra; `presentation/inngest/step-runner.ts` implementa sobre
`step.run` e `step.waitForEvent`. Consequência prática: "artigo antes do SKU",
"SKU órfão não roda", "estoque só depois da nota autorizada" e "o prazo esgotou,
reporte sem baixar" são testáveis com um fake de três linhas, e
`presentation/inngest/` continua sendo uma pasta removível.

A tradução de vocabulário fica na borda: o use case diz
`correlacaoPor: 'vendaId'`, o adaptador escreve `match: 'data.vendaId'`.

O raciocínio completo, com as alternativas rejeitadas, está nas ADRs:
[001](specs/001-integracao-produtos-precos/plan.md#3-decisões) ·
[002](specs/002-integracao-venda/plan.md#3-decisões).

## ⚙️ Variáveis de ambiente

`cp .env.example .env`. As obrigatórias são `INNGEST_EVENT_KEY`,
`INNGEST_SIGNING_KEY`, `CORE_BASE_URL`, `CORE_API_KEY`, `DATABASE_URL`,
`FISCAL_BASE_URL`, `FISCAL_API_KEY` e `FISCAL_RETORNO_URL` — ausência derruba o
processo no boot, com o nome da variável na mensagem, em vez de virar `undefined`
na primeira chamada.

| | |
|---|---|
| `PORT`, `HOST`, `NODE_ENV`, `LOG_LEVEL`, `TZ` | servidor e log |
| `INNGEST_DEV`, `INNGEST_BASE_URL`, `INNGEST_SERVE_PATH`, `INNGEST_APP_ID` | motor |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | **obrigatórias** desde a spec 003 (`INNGEST_DEV=0`) |
| `INNGEST_SDK_URL` | só para `npm run dev` no host |
| `CORE_BASE_URL`, `CORE_API_KEY`, `CORE_TIMEOUT_MS` | core |
| `CALLBACK_TIMEOUT_MS` | callback (a URL vem no envelope) |
| `FISCAL_BASE_URL`, `FISCAL_API_KEY`, `FISCAL_TIMEOUT_MS` | autorizador fiscal |
| `FISCAL_RETORNO_URL` | **para onde o emissor devolve o veredito** |
| `VENDA_PRAZO_NOTA` | prazo da espera (`'30s'`, `'15m'`) |
| `DATABASE_URL`, `ESTOQUE_SEED` | Postgres e o estoque inicial da demo |

`FISCAL_RETORNO_URL` é obrigatória de propósito: sem ela toda run ficaria suspensa
até o prazo esperando um retorno que ninguém enviou — a falha mais cara de
diagnosticar deste workflow, e a que menos parece uma falha.

Apontar para os serviços reais não exige alteração de código:

```bash
CORE_BASE_URL=https://core.exemplo.com CORE_API_KEY=chave \
FISCAL_BASE_URL=https://emissor.exemplo.com FISCAL_API_KEY=chave \
  docker compose up -d app
```

### Formato de log

Uma linha JSON por evento, com nível textual e instante legível:

```json
{"level":"INFO","time":"2026-08-13 10:37:25.495","pid":1,"hostname":"app","itens":8,"msg":"Schema do workflow de venda aplicado"}
```

`TRACE` · `DEBUG` · `INFO` · `WARNING` · `ERROR` · `FATAL` — `WARNING` porque o
rótulo do pino é `warn`, e a saída fala a língua de quem lê o plantão, não a da
biblioteca. `time` é hora local do container: `TZ` no compose, porque o formato
não carrega offset e o default das imagens é UTC.

O formato vive em [log-format.ts](src/infrastructure/logging/log-format.ts) e é
aplicado nos **dois** pinos da aplicação — o port `Logger` e o do Fastify, que é
independente e responde pelas linhas de requisição. Quem os une é o `main.ts`:
`presentation/` não importa `infrastructure/`, então a escolha do formato desce
do composition root. Os mocks repetem o formato em
[docker/mock-log.mjs](docker/mock-log.mjs) — zero dependência, um arquivo só para
os três, de modo que `docker compose logs` sai uniforme.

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
  trigger, ids de passo e memoização. No workflow de venda, ele vai até
  `executeStep('aguardar-nota-fiscal')` — o que, convenientemente, é a prova de
  que a run **de fato** suspende ali. O que o engine não modela (retentativa e
  entrega de sinal são do servidor) fica no nível do use case e no roteiro de demo.

```bash
npm run check          # 729 testes
npm run test:coverage  # ~98% linhas, ~94% branches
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

Na spec 001 ele subia provisionado e só respondia `SELECT 1`, com a escolha de
ORM adiada até existir um caso de uso concreto. A venda é esse caso, e a decisão
foi **SQL puro sobre o `pg`**, sem ORM: são seis tabelas, e as duas partes que
importam — `ON CONFLICT DO UPDATE` para idempotência e `SELECT … FOR UPDATE` para
o lock da baixa de estoque — são exatamente as que um ORM esconderia.

```
venda ──┬── venda_item        estoque
        ├── venda_pagamento   estoque_movimento   ← (venda_id, numero_item)
        └── nota_fiscal
```

O schema é aplicado **no boot**, com `CREATE TABLE IF NOT EXISTS`. Em
`docker/postgres/init/` ele rodaria uma única vez, na criação do volume — e quem
já tivesse o volume nunca veria as tabelas novas.

A chave primária de `estoque_movimento` é a razão de a tabela existir: é a
identidade do movimento, e é o que impede uma retentativa de baixar o mesmo item
duas vezes. Detalhes em
[contracts/persistencia.md](specs/002-integracao-venda/contracts/persistencia.md).

## 📌 Notas

- O compose usa `inngest start` com Postgres e Redis dedicados: o histórico de
  runs e as esperas em curso sobrevivem a `docker compose restart inngest`
  ([spec 003](specs/003-motor-duravel/spec.md)). O modo efêmero `inngest dev`,
  que era o default até então, ficou como bloco comentado no
  [docker-compose.yml](docker-compose.yml) — dispensa chaves, ao custo de perder
  tudo a cada restart.
- O formato de corpo das três rotas do core é **presumido** (premissas P-01 a P-03
  da [spec 001](specs/001-integracao-produtos-precos/spec.md#8-premissas)); o do
  emissor fiscal também (P-10 a P-12 da
  [spec 002](specs/002-integracao-venda/spec.md#8-premissas)). Os mocks
  implementam a presunção. Confirmar antes do go-live.
- Sem autenticação nos endpoints — **inclusive no webhook do retorno fiscal**
  (premissa P-13). Em produção isso exige assinatura HMAC ou mTLS: sem elas,
  qualquer um "autoriza" uma venda e dispara baixa de estoque.
- O `fiscal-mock` gera chave de acesso com DV módulo 11 válido e XML no formato de
  [docs/exemplo-nota-fiscal.xml](docs/exemplo-nota-fiscal.xml), mas sem assinatura
  e sem valor fiscal.
- O domínio `Product` do template segue no repo como referência viva do padrão.

## 📄 Licença

ISC
