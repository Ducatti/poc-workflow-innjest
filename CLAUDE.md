# Instruções para agentes

API Fastify em TypeScript com workflows Inngest, estruturada em Clean Architecture
/ ports & adapters. DI com TSyringe, **sem decorators** — o wiring é explícito no
composition root.

Este arquivo cobre o que não é óbvio ao olhar o código e o que costuma ser feito
errado aqui. Estrutura e visão geral estão no [README](README.md); requisitos,
decisões e critérios de aceite em
[specs/001-integracao-produtos-precos/](specs/001-integracao-produtos-precos/).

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
   é dado de negócio e o laço deve seguir.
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
validação (`INV-A07`), não algo deixado para o motor decidir.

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

## Verificação

```bash
npm run check          # typecheck + lint + testes — o mesmo que roda no pre-commit
npm run test:coverage  # thresholds em vitest.config.ts
npm run build          # usa tsconfig.build.json; testes não vão para dist/

docker compose up -d --build   # stack completo; roteiro em specs/001-*/demo.md
```

Rode `npm run check` antes de considerar uma tarefa concluída. Comportamento de
workflow que só se prova com o stack de pé (retry, replay, idempotência) tem
roteiro manual em
[specs/001-integracao-produtos-precos/demo.md](specs/001-integracao-produtos-precos/demo.md).

## Se este repo veio do template

O domínio de exemplo (`Product`) segue no repo como referência viva do padrão; o
domínio real é a integração (`Artigo`, `Sku`, `Preco`). Um terceiro adaptador de
entrada (CLI, outra fila) entra como `presentation/<nome>/` e reaproveita os mesmos
use cases — não duplique regra de negócio no adaptador.
