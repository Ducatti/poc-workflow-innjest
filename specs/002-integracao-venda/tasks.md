# Tasks 002 — Etapas

Cada etapa cita os requisitos que fecha. Etapa sem requisito é escopo inventado;
requisito sem etapa é buraco de planejamento.

Ordem pensada para o repo ficar verde ao fim de cada etapa — `npm run check` é o
portão.

---

## T-01 — Domínio da venda ✅

Cria `domain/entities/venda.ts` e `domain/validation/dinheiro.ts`.

- `Venda`, `ItemVenda`, `PagamentoVenda`, `FORMAS_PAGAMENTO`
- `createVenda` com INV-V01 a INV-V19
- totais **derivados**, conferidos contra os pagamentos
- `contarEtapasDaVenda`

**Fecha** RF-34, RF-35, RF-36 · **Contratos** [domain-invariants.md](contracts/domain-invariants.md)
**Testes** uma invariante por caso; a de ponto flutuante (`0.1 × 3 = 0.30`) é a
que justifica `dinheiro.ts` existir.

## T-02 — Domínio da nota fiscal e do estoque ✅

`domain/entities/nota-fiscal.ts`, `domain/entities/estoque.ts`, e os 9 códigos
novos em `domain/errors/domain.errors.ts`.

- `createNotaFiscal` com INV-N01 a INV-N09
- `BaixaEstoque` com `jaAplicada`
- `TipoIntegracao` ganha `VENDA`; `TipoItem` ganha `VENDA`, `ITEM`, `NOTA_FISCAL`
- `FalhaIntegracao` ganha `numeroItem`

**Fecha** RF-50 · **Contratos** [domain-invariants.md](contracts/domain-invariants.md)

## T-03 — Ports ✅

- `step-runner.ts`: `waitFor` + `EsperaExterna` — **a peça nova**
- `venda.repository.ts`, `estoque.repository.ts`, `emissor-fiscal.gateway.ts`
- `integration-queue.ts`: `enfileirarVenda`, `publicarRetornoFiscal`

**Fecha** RNF-08 · **Contratos** [events.md](contracts/events.md#a-espera)

> O `waitFor` devolve `T | null`, e não lança no timeout. É o que permite ao use
> case tratar a contingência explicitamente em vez de deixá-la virar uma run
> vermelha sem relatório.

## T-04 — `IntegrarVendaUseCase` ✅

A orquestração inteira, testável sem motor, sem banco e sem rede.

- ordem: validar → persistir → solicitar → **aguardar** → registrar → baixar
- prazo esgotado, rejeição, falha por item, retorno correlacionado à venda errada

**Fecha** RF-37 a RF-45, RF-51, RNF-09 · **Aceite** CA-17, CA-18, CA-21, CA-22, CA-23, CA-27, CA-29

## T-05 — Ingestão e webhook ✅

`EnfileirarVendaUseCase` (default do `requestId` = `Venda_Id`) e
`RegistrarRetornoFiscalUseCase` (valida antes de publicar).

**Fecha** RF-32, RF-49, RF-50 · **Decisões** ADR-012, ADR-016

## T-06 — Persistência ✅

- `postgres.pool.ts` ganha `Banco` (`query` + `transacao`)
- `schema.ts`: DDL idempotente + seed
- `venda.postgres.repository.ts`, `estoque.postgres.repository.ts`

**Fecha** RF-46, RF-47, RF-48, RF-54, RF-55, RF-56, RNF-14
**Contratos** [persistencia.md](contracts/persistencia.md) · **Decisões** ADR-013, ADR-014

## T-07 — Emissor fiscal ✅

`emissor-fiscal.gateway.ts` + `mappers/emissor-request.mapper.ts`;
`fetch-json.ts` ganha `ERROS_DO_EMISSOR` e `postJsonComResposta`.

**Fecha** RF-38, RF-52, RNF-12, RNF-13 · **Contratos** [emissor-fiscal.md](contracts/emissor-fiscal.md)

## T-08 — Adaptador Inngest ✅

- `events.ts`: `vendaRecebida` (gatilho) e `retornoFiscalRecebido` (sinal)
- `step-runner.ts`: `waitFor` sobre `step.waitForEvent`
- `error-mapper.ts`: 7 códigos não-retentáveis
- `functions/integracao-venda.function.ts` + registro no `index.ts`

**Fecha** RF-39, RF-40, RF-53 · **Aceite** CA-19, CA-20 · **Decisões** ADR-010, ADR-017

## T-09 — Borda HTTP ✅

Schemas TypeBox, controller, presenter, rotas; `error-mapper` com os 7 códigos.

**Fecha** RF-30, RF-31, RF-33 · **Aceite** CA-16
**Contratos** [http-api.md](contracts/http-api.md)

## T-10 — Composition root e config ✅

6 tokens, `App.preparar()`, e as env novas — `FISCAL_*`, `VENDA_PRAZO_NOTA`,
`ESTOQUE_SEED`.

**Fecha** RF-55, RF-59

## T-11 — `fiscal-mock` e compose ✅

Autorizador falso com as duas pernas, chave de acesso com DV válido, XML no
formato do exemplo, e os quatro gatilhos por prefixo. `callback-mock` passa a
validar os tipos de venda.

**Fecha** RF-57, RF-58 · **Contratos** [emissor-fiscal.md](contracts/emissor-fiscal.md#o-fiscal-mock)

## T-12 — Spec, README e roteiro de aceite ✅

Este diretório, mais README e CLAUDE.md atualizados, e o [demo.md](demo.md).

**Fecha** RNF-11

---

## T-13 — Aceite manual ✅ *2026-08-13*

Roteiro do [demo.md](demo.md) executado; CA-24 a CA-30 marcados na
[tabela de critérios](spec.md#6-critérios-de-aceite).

O que só o stack de pé provou:

| # | Por que não dava para automatizar |
|---|---|
| CA-24 | ciclo completo com as duas pernas HTTP e o Postgres de verdade |
| CA-25 | sobreviver a `docker compose restart app` no meio da espera |
| CA-26 | várias runs suspensas com retornos fora de ordem |
| CA-28 | retentativa é do servidor do Inngest, não do SDK |
| CA-30 | janela de idempotência de 24h do motor |

## T-14 — Correções que a demo cobrou ✅

Nenhuma delas aparecia na suíte, e todas ganharam teste:

1. **SQLSTATE classe 23 → `BANCO_CONFLITO`, não-retentável.** A chave de acesso
   duplicada queimava quatro tentativas e reportava "banco fora do ar" para um
   banco saudável. `postgres.pool.ts` + `error-mapper` dos dois adaptadores.
2. **Numeração do `fiscal-mock` semeada pelo relógio.** Começando em 1, um
   restart do container reemitia chave de acesso — sintoma real com causa
   artificial.
3. **`FISCAL_MOCK_DELAY_MS` e `VENDA_PRAZO_NOTA` interpolados no compose.** Os
   comandos do roteiro que ajustam essas variáveis não tinham efeito nenhum,
   porque o valor estava fixo no YAML.

**Fecha** RF-53a · **Decisões** ADR-013 (emenda)

---

## Rastreabilidade

| Requisito | Etapa |
|---|---|
| RF-30, RF-31, RF-33 | T-09 |
| RF-32 | T-05 |
| RF-34 a RF-36 | T-01 |
| RF-37 a RF-45 | T-04 |
| RF-46 a RF-48 | T-06 |
| RF-49, RF-50 | T-05 |
| RF-51 | T-04 |
| RF-52, RF-53 | T-07, T-08 |
| RF-54 a RF-56 | T-06 |
| RF-57, RF-58 | T-11 |
| RF-59 | T-10 |
| RNF-08 | T-03 |
| RNF-09 | T-04 |
| RNF-10, RNF-11 | todas |
| RNF-12, RNF-13 | T-07 |
| RNF-14 | T-06 |
| RF-53a | T-14 |
