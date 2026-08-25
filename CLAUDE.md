# Instruções para agentes

API Fastify em TypeScript com workflows Inngest, estruturada em Clean Architecture
/ ports & adapters. DI com TSyringe, **sem decorators** — o wiring é explícito no
composition root.

Este arquivo cobre o que não é óbvio ao olhar o código e o que costuma ser feito
errado aqui. Estrutura e visão geral estão no [README](README.md); requisitos,
decisões e critérios de aceite em [specs/](specs/) — spec 001 (catálogo) e
spec 002 (venda com emissão fiscal assíncrona).

O repo segue **SDD**: a spec é escrita antes do código e continua sendo a fonte da
verdade. Mudou comportamento? Atualiza a spec no mesmo commit. Convenções em
[specs/README.md](specs/README.md).

## Regra de dependência

```
presentation ─┐
              ├─> application ──> domain
infrastructure┘
```

- `domain/` — dado e regra pura. Zero import de outra camada ou de framework.
- `application/` — use cases + os `ports/` que eles exigem. Só depende de `domain`.
- `infrastructure/` — implementa ports (persistência, log, HTTP de saída).
- `presentation/http/` — controllers, rotas, schemas, presenters.
- `presentation/inngest/` — funções de workflow, contratos de evento, `StepRunner`.
- `main/` — composition root. **Única camada que pode importar de todas.**

Verificado no lint (`no-restricted-imports` por camada em `eslint.config.mjs`).
Arquivos `*.test.ts` são isentos — é papel deles atravessar camadas.

`inngest` e `pg` estão na lista de frameworks proibidos em `domain/` e
`application/`, junto com fastify/tsyringe/pino/typebox. Isso não é cosmético: é o
que sustenta o port `StepRunner` (ver abaixo).

## Receita: adicionar um endpoint

Nesta ordem. Pular etapa costuma gerar código na camada errada.

1. **Domínio** (se houver conceito novo): entidade em `domain/entities/` com as
   invariantes numa factory `createX()`; erro em `domain/errors/domain.errors.ts`
   estendendo `DomainError`, com um `code` — **sem `statusCode`**.
2. **Port** (se precisar de capacidade nova): interface em `application/ports/`.
3. **Use case**: `application/use-cases/<nome>.usecase.ts`, uma classe com um
   `execute()`. Dependências chegam pelo construtor, como tipos dos ports.
4. **Contrato HTTP**: schema TypeBox em `presentation/http/schemas/`, exportando
   também o tipo via `Static<typeof X>`. Adicione a `sharedSchemas` se for
   reutilizável no OpenAPI.
5. **Presenter**: `presentation/http/presenters/` traduz entidade → DTO do contrato.
6. **Controller**: recebe dados simples, devolve o DTO. Sem `FastifyRequest`/`FastifyReply`.
7. **Rota**: `presentation/http/routes/`, declarando `schema` com os schemas TypeBox.
8. **Registrar no composition root**: token em `main/tokens.ts`, factory em
   `main/container.ts`, campo em `AppDependencies` (definido em
   `presentation/http/server.ts` — o adaptador declara o que precisa).
9. **Mapear o erro**: se criou erro de domínio, adicione o `code` em
   `STATUS_BY_DOMAIN_CODE` (`presentation/http/error-mapper.ts`). Sem isso ele
   cai em 500 — de propósito.
10. **Testes**: unitário do use case (injeção manual, sem container) e integração
    via `buildServer(deps, { logger: false })` + `app.inject()`. Dublês em
    `src/test/fakes.ts`.

## Receita: adicionar um workflow

Nesta ordem. A orquestração é o valor; o resto é transporte.

1. **Domínio**: entidade + invariantes na factory `createX()`; erro em
   `domain.errors.ts` com `code`, e o `code` acrescentado a `CODIGOS_FALHA`.
2. **Ports** que o use case exige, em `application/ports/`.
3. **Use case de orquestração**: `execute(input, steps: StepRunner)`. O `steps`
   chega no `execute()` e **não** no construtor — é capacidade de escopo da run.
   Use `steps.run()` quando a falha aborta o fluxo, `steps.tryRun()` quando a falha
   é dado de negócio e o laço deve seguir, `steps.waitFor()` quando o fluxo depende
   de um sinal externo (ver abaixo).
4. **Contrato de evento** em `presentation/inngest/events.ts`, com `eventType()` +
   `staticSchema<T>()`.
5. **Função** em `presentation/inngest/functions/`: recebe `client` e use case por
   parâmetro, monta o `StepRunner` com `toStepRunner(step)` e delega. O handler é
   fino; nada de regra de negócio aqui.
6. **Registrar** em `functions/index.ts` (`buildInngestFunctions`) — nada descobre
   função sozinho, e o sintoma de esquecer é um evento que nunca dispara nada.
7. **Wiring** em `main/tokens.ts` + `main/container.ts`.
8. **Ingestão**, se houver: use case que publica pelo port `IntegrationQueue`, mais
   schema/controller/rota HTTP (receita de endpoint acima).
9. **Testes**: unitário do use case com `createStepRunnerSpy()` (assertar a ordem é
   comparar `steps.ids`), e `InngestTestEngine` para trigger e ids de passo.
10. **Spec**: requisito novo em `spec.md`, decisão com alternativa real em
    `plan.md`, critério de aceite verificável.

### Ids de passo

Derive de **chave de negócio**, nunca de índice de array, `Date.now()` ou UUID
novo. O motor memoiza pelo id: id instável reexecuta o passo e repete o efeito
colateral. Chave duplicada no payload gera id duplicado, que o motor resolve
silenciosamente reusando o primeiro resultado — por isso duplicata é erro de
validação (`INV-A07` em artigo, `INV-V08` em venda), não algo deixado para o motor
decidir.

### Esperar por sinal externo (`steps.waitFor`)

Quando o fluxo depende de um terceiro que responde **depois** — autorizador
fiscal, aprovação humana, confirmação de pagamento:

1. Declare o nome do sinal **no use case**, não em `events.ts` (ADR-010):
   `presentation/inngest/events.ts` importa a constante para montar o `eventType`,
   e assim os dois lados não têm como divergir. Um `waitForEvent` esperando um
   nome e um publisher usando outro **compila** — e o sintoma é uma run pendurada
   até o prazo.
2. A correlação precisa existir nos **dois** eventos, no topo do `data`. Se o
   gatilho só tem a chave aninhada (`data.venda.Venda_Id`), eleve-a
   (`data.vendaId`) — não existe expressão de `match` que alcance o aninhado de um
   lado e o topo do outro.
3. `waitFor` devolve `T | null`. **Trate o `null`**: prazo esgotado é caminho de
   negócio, não exceção. Deixar virar erro genérico troca um relatório útil por
   uma run vermelha sem informação.
4. O passo cujo efeito depende do sinal (baixa de estoque, envio de mercadoria)
   vem **depois** da conferência do veredito, nunca antes.

O port fala o vocabulário da aplicação (`correlacaoPor: 'vendaId'`); o adaptador
traduz para o do motor (`match: 'data.vendaId'`). Esse prefixo é conhecimento de
borda e não sobe para `application/`.

### Idempotência é do adaptador quando o efeito é externo

Passo memoizado protege **entre** requisições. Dentro de uma tentativa a função
pode rodar de novo — `UPDATE` que efetivou com a conexão caindo antes da
resposta. Para efeito colateral que não pode repetir (baixar estoque, cobrar),
a defesa é uma **identidade do movimento** no próprio banco:
`estoque_movimento (venda_id, numero_item)`, consultada antes de subtrair. Ver
ADR-014.

### Erro de passo atravessa serialização

Passo que esgota as retentativas reaparece como `StepError` com apenas
`name`/`message`/`stack` — a instância de `DomainError` e o `code` se perdem. O
`failure-codec.ts` codifica `<CODE>: <mensagem>` para o relatório de callback ter o
que reportar. Erro novo precisa do `code` em `CODIGOS_FALHA`, senão aparece como
`ERRO_DESCONHECIDO`.

### Inngest SDK v4 — o que muda em relação a todo exemplo antigo

| v3 (não compila) | v4 |
|---|---|
| `createFunction(cfg, { event }, handler)` | `triggers` **dentro** da cfg |
| `new Inngest({ schemas: new EventSchemas()… })` | `eventType(nome, { schema })` |
| `serve({ signingKey, baseUrl, … })` | opções no **construtor do cliente** |
| default dev | default **cloud** — exige `isDev`/`INNGEST_DEV=1` |
| `serveHost` | `serveOrigin` |

Neste repo o motor roda em **modo durável** desde a spec 003: `inngest start` com
Postgres e Redis dedicados, e o app com `INNGEST_DEV=0`. Consequência prática: o
tráfego é assinado, e **chave divergente entre motor e app falha em silêncio** —
os dois sobem saudáveis, o sync não acontece e o painel mostra zero apps.
`docker compose up` exige `.env` de propósito (RF-25 foi revogado; ver ADR-018).

`step.waitForEvent(id, { event, match, timeout })` devolve o evento ou **`null`**
no timeout — nunca lança.

### Limitação do `@inngest/test` com `waitForEvent`

Não dá para devolver um passo de espera memoizado: o engine valida o evento antes
de resolver a promise do resultado, então `event.name` sai `undefined` e qualquer
dublê é rejeitado com `EventValidationError`. Teste até
`executeStep('<id-da-espera>')` — que já prova que a run suspende ali — e cubra a
retomada no nível do use case, com `createStepRunnerSpy({ sinais })`.

## Anti-padrões neste repo

- **Não use `container.resolve()` fora de `main/`.** É o padrão comum em exemplos
  de TSyringe + Fastify, e era o que este repo fazia antes — mas quebra o teste e
  esconde o grafo. Dependência chega por parâmetro.
- **Não use `@injectable()` / `@inject()`.** Não há `experimentalDecorators` no
  tsconfig; o wiring é `useFactory` em `main/container.ts`.
- **Não coloque `statusCode` em erro de domínio.** HTTP é decidido em
  `error-mapper.ts`.
- **Não escreva JSON Schema à mão.** Use TypeBox, senão perde a checagem de
  contrato em tempo de compilação.
- **Não esqueça o passo 8.** O wiring é manual; nada descobre use case sozinho, e
  a falha só aparece em runtime.
- **Imports relativos precisam da extensão `.js`** (`module: NodeNext`), inclusive
  apontando para arquivos `.ts`.
- **Não importe `inngest` em `application/` nem em `domain/`.** A capacidade de
  executar de forma durável chega pelo port `StepRunner`. O lint bloqueia.
- **Não orqueste dentro do `createFunction`.** Regra de negócio no adaptador torna
  `presentation/inngest/` não-removível e exige o motor para testar a ordem dos
  passos.
- **Não use `Type.Ref` em schema que tipa `body`.** O type provider do Fastify
  reexporta `typebox` v1 e resolve referência como `unknown` — o body chega
  `unknown[]` e o contrato deixa de ser verificado na entrada. Inline os schemas de
  item.
- **Não conte com coerção do ajv.** Ela está desligada (`coerceTypes: false` em
  `server.ts`) porque convertia `null` para `''` num `anyOf`, apagando a diferença
  entre `Sku: null` (preço de artigo) e um SKU.
- **Não escreva `*/` dentro de comentário de bloco** (ex.: `specs/001-*/spec.md`).
  Fecha o comentário e o arquivo não parseia. Escreva o caminho completo.
- **Não compare dinheiro sem arredondar a diferença.** `169.80 - 169.79` dá
  `0.010000000000019327`, que é maior que um centavo. Use
  `domain/validation/dinheiro.ts`.
- **Não interpole valor em SQL.** Sempre `$1`, `$2`. E leia `NUMERIC` como string:
  o driver não converte de propósito, para não perder precisão em silêncio.
- **Não trate todo erro do banco como indisponibilidade.** Violação de integridade
  (SQLSTATE classe 23) é determinística: retentar recebe a mesma recusa. Ela vira
  `BANCO_CONFLITO`, não-retentável. Confundir as duas queima quatro tentativas e
  manda o plantão investigar um banco saudável — foi o que a demo da spec 002
  pegou.
- **Não fixe no compose valor que a demo precisa ajustar.** `FISCAL_MOCK_DELAY_MS`
  e `VENDA_PRAZO_NOTA` são `${VAR:-default}`: com valor literal, o
  `VAR=x docker compose up -d` do roteiro não tem efeito nenhum e falha em
  silêncio.
- **Não confie no schema TypeBox para obrigatoriedade condicional.** "Chave de
  acesso obrigatória quando AUTORIZADA" é regra de negócio e mora na factory; como
  `anyOf` produziria uma mensagem de erro ilegível para quem integra.
- **Não registre rota com prefixo terminando no recurso e caminho `'/'`.** Sai
  `/integracoes/vendas/` no OpenAPI, com barra final, fora do padrão dos demais.
  Use o prefixo do grupo e o caminho completo na rota.
- **Não configure o formato de log só no `PinoLogger`.** A aplicação emite por
  **dois** pinos independentes: o port `Logger` e o do Fastify (`buildServer`).
  Mexer em um deixa as linhas de requisição no default (`"level":30`, epoch). O
  formato é um só, em `infrastructure/logging/log-format.ts`, e quem o entrega
  aos dois é o `main.ts` — `presentation/` não pode importar `infrastructure/`.
  Os mocks repetem o formato em `docker/mock-log.mjs`, que é o motivo de o
  `build.context` deles ser `./docker` e não o diretório de cada um.

## Verificação

```bash
npm run check          # typecheck + lint + testes — o mesmo que roda no pre-commit
npm run test:coverage  # thresholds em vitest.config.ts
npm run build          # usa tsconfig.build.json; testes não vão para dist/

docker compose up -d --build   # stack completo; roteiro em specs/001-*/demo.md
```

Rode `npm run check` antes de considerar uma tarefa concluída. Comportamento de
workflow que só se prova com o stack de pé (retry, replay, idempotência, espera
sobrevivendo a restart) tem roteiro manual em
[demo 001](specs/001-integracao-produtos-precos/demo.md) e
[demo 002](specs/002-integracao-venda/demo.md).

O schema do Postgres é aplicado no boot por `app.preparar()`, não por
`docker/postgres/init/` — aquele diretório roda uma vez só, na criação do volume,
e quem já tem volume nunca veria tabela nova. `buildApp` continua **sem I/O**, o
que é o que permite ao teste do composition root resolver todos os tokens sem
banco de pé.

## Se este repo veio do template

O domínio de exemplo (`Product`) segue no repo como referência viva do padrão; o
domínio real é a integração de catálogo (`Artigo`, `Sku`, `Preco`) e a venda
(`Venda`, `NotaFiscal`, estoque). Um terceiro adaptador de entrada (CLI, outra
fila) entra como `presentation/<nome>/` e reaproveita os mesmos use cases — não
duplique regra de negócio no adaptador.
