# Plan 002 — Desenho técnico

Como a [spec.md](spec.md) será implementada. Decisões com alternativa real estão
como ADR, com o custo de reverter. Etapas em [tasks.md](tasks.md).

**Base verificada** — Inngest TypeScript SDK **v4** (`inngest@4.16.0`). O que
esta spec usa e a 001 não: `step.waitForEvent(id, { event, match, timeout })`,
que devolve o evento recebido ou **`null`** no timeout — nunca lança. Em v4 o
`event` aceita `string` ou `EventType`, e `match` é uma expressão sobre o payload
(`'data.vendaId'`), comparada entre o evento de gatilho e o sinal aguardado.

---

## 1. Visão

```mermaid
flowchart LR
  PDV -->|POST /integracoes/vendas| HTTP[presentation/http]
  HTTP -->|IntegrationQueue| Inngest[(Inngest)]
  Inngest -->|POST /api/inngest| WF[presentation/inngest]
  WF -->|IntegrarVendaUseCase| UC[application]
  UC -->|StepRunner.run| WF
  UC -->|VendaRepository / EstoqueRepository| PG[(Postgres)]
  UC -->|EmissorFiscalGateway| FIS[fiscal-mock / emissor real]
  FIS -.->|POST /integracoes/vendas/nota-fiscal| HTTP
  HTTP -->|IntegrationQueue.publicarRetornoFiscal| Inngest
  Inngest -.->|sinal correlacionado| WF
```

A seta pontilhada é a diferença desta spec. Ela sai do emissor, entra por uma
rota HTTP comum, vira evento e **volta para a run que já estava esperando**. Não
há polling, não há conexão aberta, não há processo bloqueado.

## 2. Fluxo do UC-03

```mermaid
sequenceDiagram
  participant I as Inngest
  participant F as function integracao-venda
  participant U as IntegrarVendaUseCase
  participant DB as Postgres
  participant E as emissor fiscal
  participant W as webhook /nota-fiscal

  I->>F: run (event.data)
  F->>U: execute(input, steps)
  U->>I: step.run("validar-venda")
  Note over U,I: falha aqui = NonRetriableError,<br/>zero escrita, zero emissão
  U->>I: step.run("persistir-venda")
  I->>DB: INSERT venda + itens + pagamentos (1 transação)
  U->>I: step.run("solicitar-nota-fiscal")
  I->>E: POST /api/nfe/emitir  →  202 { Protocolo }
  U->>I: step.waitForEvent("aguardar-nota-fiscal")
  Note over I: run SUSPENSA — nenhum processo ocupado
  E-->>W: POST /integracoes/vendas/nota-fiscal
  W-->>I: publica venda/nota.retornada
  I-->>U: retoma, com os passos anteriores memoizados
  alt prazo esgotou (null)
    U->>I: step.run("callback-falhas")
    Note over U: NOTA_FISCAL_NAO_RETORNOU,<br/>estoque intacto
  else nota chegou
    U->>I: step.run("registrar-nota-fiscal")
    alt rejeitada
      U->>I: step.run("callback-falhas")
      Note over U: run verde: rejeição é dado de negócio
    else autorizada
      loop cada item
        U->>I: step.run("estoque:1:SKU-001-PRETO-M")
        I->>DB: baixa idempotente + movimento
      end
    end
  end
```

## 3. Decisões

### ADR-010 — O nome do sinal mora no use case, não no adaptador

**Contexto.** A espera precisa nomear o evento aguardado. Os nomes de evento
vivem em `presentation/inngest/events.ts` (ADR-004), e `application/` não pode
importar de `presentation/` — o lint bloqueia.

**Decisão.** A constante `SINAL_RETORNO_FISCAL` é declarada no
`integrar-venda.usecase.ts`, e `events.ts` a **importa** para montar o
`eventType`. A direção `presentation → application` é permitida.

```ts
// application/use-cases/integrar-venda.usecase.ts
export const SINAL_RETORNO_FISCAL = 'venda/nota.retornada'

// presentation/inngest/events.ts
export const EVENTO_RETORNO_FISCAL = SINAL_RETORNO_FISCAL
export const retornoFiscalRecebido = eventType(EVENTO_RETORNO_FISCAL, { … })
```

**Racional.** Quem espera é a orquestração, e o nome do sinal é parte dela — do
mesmo jeito que a ordem dos passos. Importar a constante garante que os dois
lados não divirjam: um `waitForEvent` esperando `venda/nota.retornada` enquanto o
webhook publica `venda/nota.autorizada` **compila**, e o sintoma é uma run
pendurada até o prazo. É a classe de defeito mais cara deste workflow, e o
compilador passa a impedi-la.

**Alternativa rejeitada.** O nome viajar no `event.data`, injetado pela função.
Mantém todos os nomes em `events.ts`, mas troca uma constante compartilhada por
uma string de runtime — exatamente o acoplamento frouxo que produz o defeito
acima.

**Custo de reverter.** Trivial: mover a constante e passar por parâmetro.

---

### ADR-011 — Totais derivados dos itens, conferidos contra os pagamentos

**Contexto.** O cupom traz quantidade, preço unitário e desconto por item. Traz
também, tipicamente, um total. Dois números para a mesma coisa.

**Decisão.** `createVenda` **deriva** `valorBruto`, `valorDesconto` e
`valorTotal` dos itens, e não aceita total no payload. A conferência é contra a
**soma dos pagamentos**, com tolerância de R$ 0,01 (INV-V19).

**Racional.** Se o total enviado discordar dos itens, não existe resposta certa
sobre qual vale — e a escolha errada vira documento fiscal com valor divergente.
Derivar elimina a ambiguidade. Já os pagamentos são um número **independente**:
é o que o caixa de fato recebeu, e conferir contra ele pega erro de cadastro e
de cálculo do PDV.

A tolerância existe porque o PDV arredonda com a aritmética dele. Exigir
igualdade binária rejeitaria venda correta — e `Math.abs(169.80 - 169.79)` dá
`0.010000000000019327`, então a própria comparação precisa arredondar
(`domain/validation/dinheiro.ts`).

**Trade-off.** Um PDV cujo total é autoritativo (por regra fiscal própria)
precisaria de outro desenho. Registrado como premissa **P-16**.

---

### ADR-012 — O retorno fiscal entra por HTTP, não por `inngest.send` do emissor

**Contexto.** O veredito precisa virar um evento no motor. Ou o emissor publica
direto no Inngest, ou chama uma rota nossa que publica.

**Decisão.** Uma rota HTTP comum, `POST /integracoes/vendas/nota-fiscal`, com
schema TypeBox, validação de domínio e `202`.

**Racional.** Um autorizador fiscal sabe fazer `POST` de JSON; não deve precisar
saber que existe Inngest do outro lado, nem carregar chave de evento nossa.
Trocar uma integração trivial por uma dependência da nossa infraestrutura tornaria
o emissor real impossível de plugar sem código intermediário.

Ganho colateral: a validação acontece **antes** de o sinal existir. Retorno
malformado vira `400` para quem tem a informação para consertar, em vez de acordar
a run e falhar longe da causa.

**Trade-off.** Um salto a mais (emissor → nós → motor). Irrelevante perto do
tempo de autorização.

**Custo de reverter.** Baixo — o emissor passaria a publicar direto e a rota
sairia.

---

### ADR-013 — SQL puro no `pg`, schema aplicado no boot

**Contexto.** A [ADR-006](../001-integracao-produtos-precos/plan.md#adr-006--postgres-provisionado-sem-uso-funcional-nesta-fase)
adiou a escolha de ORM até existir um caso de uso concreto. Ele existe agora.

**Decisão.** SQL parametrizado sobre o `pg`, atrás de uma interface `Banco`
(`query` + `transacao`) que não vaza tipo do driver. Schema em
`infrastructure/persistence/schema.ts`, aplicado no boot por `app.preparar()`
com `CREATE TABLE IF NOT EXISTS`.

**Racional do "no boot"**: `docker/postgres/init/` roda **uma única vez**, na
criação do volume. Quem já subiu o compose antes desta spec tem o volume criado e
nunca veria as tabelas novas — o sintoma seria `relation "venda" does not exist`
num ambiente que subiu sem erro nenhum.

**Racional do "sem ORM"**: são seis tabelas e nove instruções. As duas partes que
importam — `INSERT … ON CONFLICT DO UPDATE` para idempotência e
`SELECT … FOR UPDATE` para o lock da baixa — são exatamente as que um ORM
esconderia atrás de abstração.

**Consequência assumida.** `CREATE TABLE IF NOT EXISTS` só cobre schema que
**cresce**. No dia em que uma coluna precisar mudar de tipo, entra Drizzle,
Kysely ou `node-pg-migrate` — com um caso concreto na mão, de novo.

**Alternativa rejeitada.** Drizzle agora. Traria migrations versionadas e tipos
gerados, ao custo de uma dependência e de um passo de build para seis tabelas.

**Emenda, depois do aceite manual.** A primeira versão traduzia **todo** erro do
driver em `BancoIndisponivelError` (retentável), com o argumento de que
classificar `SQLSTATE` traz mais risco de errar do que ganho. A demo mostrou o
buraco: o emissor falso reiniciou, reemitiu uma chave de acesso já usada, o
índice único recusou — e o passo queimou quatro tentativas num `INSERT` que
jamais passaria, reportando "banco fora do ar" para um banco saudável.

A classe **23** do SQLSTATE (violação de integridade) passou a virar
`BancoConflitoError`, não-retentável. Ela é a única que vale distinguir porque é
a única **determinística**: retentar manda o mesmo dado e recebe a mesma recusa.
As demais continuam retentáveis — inclusive erro de sintaxe (42601), porque o
custo de marcar um failover de banco como não-retentável é perder a venda que o
retry teria salvo.

---

### ADR-014 — A idempotência da baixa é do adaptador, não do motor

**Contexto.** O motor memoiza passos **entre** requisições. Dentro de uma
tentativa, porém, a função pode rodar de novo: se o `UPDATE` efetivou e a conexão
caiu antes da resposta, a retentativa subtrai o mesmo item duas vezes.

**Decisão.** Tabela `estoque_movimento` com chave primária
`(venda_id, numero_item)` — a **identidade do movimento**. A primeira coisa que
`baixar` faz é perguntar se aquele movimento existe; se existe, devolve o saldo
gravado e não toca em nada. A subtração e o registro acontecem na mesma
transação, e o saldo é lido com `SELECT … FOR UPDATE`.

**Racional.** Só quem fala com o banco consegue decidir "subtrair e registrar"
atomicamente. Um `SELECT saldo` seguido de `UPDATE` no use case perderia a
corrida com outra venda do mesmo SKU.

É o tipo de defeito que aparece uma vez a cada mil vendas e some com mercadoria
sem deixar rastro — caro de descobrir, barato de prevenir.

**Alternativa rejeitada.** Confiar só na memoização do passo. Funciona no caminho
feliz e falha exatamente no cenário que motiva usar um motor durável.

---

### ADR-015 — Rejeição da SEFAZ termina a run **verde**

**Contexto.** Um documento rejeitado é uma venda que não virou nota. Falha ou não?

**Decisão.** Não. A run retorna normalmente, com `status: 'PARCIAL'` no relatório
e um callback com `cStat` e motivo. Só viram run vermelha: payload inválido,
prazo esgotado, e falha do callback.

**Racional.** Rejeição é **resposta**, não defeito. Pintar de vermelho toda venda
que a SEFAZ recusa treina o plantão a ignorar a UI — e aí a run vermelha que
importa passa batido. O canal para o problema de negócio é o callback, que vai
para quem consegue corrigir o cadastro.

**Simétrico** com a política herdada da [ADR-007](../001-integracao-produtos-precos/plan.md#adr-007--continua-no-erro-com-callback-agregado):
falha de item é dado de negócio; o que aborta é o que impede o fluxo de existir.

---

### ADR-016 — `Venda_Id` como default do `requestId`

**Contexto.** Na spec 001, `requestId` ausente vira UUID novo (RF-03) — cada
envio é uma integração nova.

**Decisão.** Aqui o default é o `Venda_Id`.

**Racional.** Reintegrar um artigo é inofensivo; reprocessar uma venda emite um
**segundo documento fiscal** e baixa o estoque de novo. Como a venda já tem chave
de negócio única, ela é o default certo. Quem quiser reprocessar de propósito
manda um `requestId` explícito.

**Consequência na demonstração.** O exemplo publicado no `/docs` traz um
`Venda_Id` fixo, então o segundo "Try it out" devolve 202 sem disparar run — o
que é o comportamento **correto**, ao contrário do que acontecia em produtos
(onde um `requestId` fixo no exemplo era um defeito). Documentado no schema.

---

### ADR-017 — Um passo por item, chaveado pelo `NumeroItem`

**Contexto.** O mesmo SKU pode aparecer em duas linhas do cupom — é comum no
varejo. Ids de passo derivados só do SKU colidiriam.

**Decisão.** Id `estoque:<NumeroItem>:<Sku>`, e `NumeroItem` único é invariante
(INV-V08). O `NumeroItem` espelha o `det nItem` do layout da NFe.

**Racional.** Chave duplicada produz id duplicado, que o motor resolve
silenciosamente reusando o primeiro resultado — baixando **menos** estoque do que
a venda consumiu. Mesmo raciocínio do INV-A07 na spec 001: duplicata é erro de
validação, não algo deixado para o motor decidir.

**Alternativa rejeitada.** Agregar quantidades por SKU antes de baixar. Menos
chamadas, mas esconde qual linha falhou e afasta o relatório do cupom que o
operador tem na mão.

---

## 4. Estrutura de arquivos

`+` novo, `~` alterado. Nada é removido.

```
src/
├── domain/
│   ├── entities/
│   │   + venda.ts                     Venda, ItemVenda, PagamentoVenda, createVenda
│   │   + nota-fiscal.ts               NotaFiscal, createNotaFiscal
│   │   + estoque.ts                   SaldoEstoque, BaixaEstoque
│   │   ~ integracao-resultado.ts      + tipos VENDA/ITEM/NOTA_FISCAL, + numeroItem
│   ├── errors/
│   │   ~ domain.errors.ts             + 9 códigos e 8 erros
│   └── validation/
│       + dinheiro.ts                  arredondarMoeda, somarMoeda, equivalente
├── application/
│   ├── ports/
│   │   ~ step-runner.ts               + waitFor / EsperaExterna       ← a peça nova
│   │   ~ integration-queue.ts         + enfileirarVenda / publicarRetornoFiscal
│   │   + venda.repository.ts          salvar / registrarNotaFiscal
│   │   + estoque.repository.ts        baixar
│   │   + emissor-fiscal.gateway.ts    solicitarEmissao
│   └── use-cases/
│       + integrar-venda.usecase.ts        orquestração UC-03
│       + enfileirar-venda.usecase.ts      ingestão                     ← ADR-016
│       + registrar-retorno-fiscal.usecase.ts  webhook UC-04            ← ADR-012
├── infrastructure/
│   ├── http/
│   │   + emissor-fiscal.gateway.ts
│   │   + mappers/emissor-request.mapper.ts   entidade → corpo do emissor, tPag
│   │   ~ fetch-json.ts                + ERROS_DO_EMISSOR, + postJsonComResposta
│   └── persistence/
│       ~ postgres.pool.ts             + Banco (query/transacao)        ← ADR-013
│       + schema.ts                    DDL idempotente + seed de estoque
│       + venda.postgres.repository.ts
│       + estoque.postgres.repository.ts                                ← ADR-014
├── presentation/
│   ├── http/
│   │   + schemas/venda.schemas.ts
│   │   + controllers/venda.controller.ts
│   │   + presenters/venda.presenter.ts
│   │   + routes/venda.routes.ts
│   │   ~ error-mapper.ts             + 7 códigos em STATUS_BY_DOMAIN_CODE
│   │   ~ server.ts                   + rotas e schemas de venda
│   └── inngest/
│       ~ events.ts                    + vendaRecebida, retornoFiscalRecebido
│       ~ step-runner.ts               + waitFor sobre step.waitForEvent
│       ~ error-mapper.ts              + 7 códigos não-retentáveis
│       ~ integration-queue.adapter.ts + os dois publishers
│       + functions/integracao-venda.function.ts
│       ~ functions/index.ts           + a terceira função
├── main/
│   │   ~ config.ts                    + emissorFiscal, venda, sementeEstoque
│   │   ~ container.ts, ~ tokens.ts    + 6 tokens, + App.preparar()
│   │   ~ main.ts                      + await app.preparar()
└── test/
    ~ fakes.ts                         + waitFor no spy, + 3 dublês
    ~ payloads.ts                      + VENDA_COMPLETA, VENDA_MINIMA, notas

docker/
  + fiscal-mock/{Dockerfile,server.mjs}   autorizador falso, retorno por webhook
  ~ callback-mock/server.mjs              + tipos VENDA/ITEM/NOTA_FISCAL no check
~ docker-compose.yml, ~ .env.example, ~ eslint.config.mjs
```

## 5. O port que cresceu

```ts
export interface EsperaExterna {
  readonly sinal: string          // 'venda/nota.retornada'
  readonly correlacaoPor: string  // 'vendaId'
  readonly prazo: string          // '15m'
}

export interface StepRunner {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
  tryRun<T>(id: string, fn: () => Promise<T>): Promise<StepOutcome<T>>
  waitFor<T>(id: string, espera: EsperaExterna): Promise<T | null>   // novo
}
```

O adaptador faz duas traduções, ambas de borda:

| Aplicação diz | Adaptador traduz para |
|---|---|
| `correlacaoPor: 'vendaId'` | `match: 'data.vendaId'` |
| evento recebido | `evento.data` pelado (o envelope é transporte) |

E `null` continua sendo `null`: o prazo esgotado é caminho de negócio, não
exceção. É o que permite ao use case tratá-lo explicitamente em vez de deixá-lo
virar uma run vermelha sem relatório.

## 6. Configuração

| Env | Default | Obrigatória |
|---|---|---|
| `FISCAL_BASE_URL` | — | **sim** |
| `FISCAL_API_KEY` | — | **sim** |
| `FISCAL_RETORNO_URL` | — | **sim** |
| `FISCAL_TIMEOUT_MS` | `10000` | não |
| `VENDA_PRAZO_NOTA` | `15m` | não |
| `ESTOQUE_SEED` | vazio | não |

`FISCAL_RETORNO_URL` é obrigatória de propósito: sem ela toda run ficaria
suspensa até o prazo esperando um retorno que ninguém enviou — a falha mais cara
de diagnosticar deste workflow, e a que menos parece uma falha.

`VENDA_PRAZO_NOTA` é env, e não constante, porque a demonstração da contingência
precisa dele curto. O compose usa `2m`.

## 7. Testes

| Nível | Alvo | Ferramenta |
|---|---|---|
| Unitário | invariantes de `createVenda` e `createNotaFiscal`, uma por caso | Vitest puro |
| Unitário | aritmética de dinheiro, incluindo a comparação com tolerância | Vitest puro |
| Unitário | `IntegrarVendaUseCase`: ordem, rejeição, prazo esgotado, falha por item, retorno cruzado | `StepRunnerSpy` com `sinais` + dublês |
| Unitário | `EstoquePostgresRepository`: idempotência, lock, as duas recusas | `Banco` falso por prefixo de SQL |
| Unitário | `VendaPostgresRepository`: transação, upsert, opcionais como NULL | idem |
| Unitário | `EmissorFiscalHttpGateway`: tabela status → erro, `Retry-After`, segredo fora do log | `fetch` dublado |
| Unitário | `emissor-request.mapper`: `tPag` por forma, opcional omitido | Vitest puro |
| Integração | as duas rotas: 202, 400, exemplos do OpenAPI válidos no domínio | `buildServer` + `app.inject()` |
| Workflow | `integracao-venda.function` **até a suspensão**: ids, `match`, `timeout` | `InngestTestEngine` |

**O que o nível de workflow não cobre.** O `@inngest/test` não consegue devolver
um `waitForEvent` memoizado: ele valida o evento antes de resolver a promise do
resultado, então `event.name` sai `undefined` e a validação rejeita qualquer
dublê. Por isso o teste do engine vai até `executeStep('aguardar-nota-fiscal')`
— o que, convenientemente, é a prova de que a run **de fato** suspende ali — e a
retomada é verificada no nível do use case e no roteiro de demo (CA-24).

## 8. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Premissas P-10/P-11 (contrato do emissor) erradas | Alto — o desenho da espera depende do retorno por webhook | Isolado no gateway + mapper; `fiscal-mock` implementa a premissa; confirmar antes do go-live |
| Webhook sem autenticação (P-13) | Alto em produção — qualquer um "autoriza" uma venda | Fora de escopo declarado; a validação de `Venda_Id` cruzado (RF-51) limita o estrago |
| Prazo mal dimensionado | Vendas em contingência desnecessária | `VENDA_PRAZO_NOTA` por env, e o caminho de contingência é testado (CA-27) |
| Baixa dupla de estoque | Alto — some mercadoria sem rastro | ADR-014, com teste de movimento já registrado |
| Schema aplicado no boot com múltiplas réplicas | Baixo — corrida no `IF NOT EXISTS` | Idempotente; no pior caso uma réplica perde a corrida e segue |
| XML no payload do evento e no banco | Estado da run engorda | Aceito na POC; `FISCAL_MOCK_XML=0` desliga, e em produção o XML pode virar referência a storage |
