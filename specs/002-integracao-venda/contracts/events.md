# Contrato — Eventos Inngest (venda)

Fonte da verdade em código: `src/presentation/inngest/events.ts`.

Continua valendo tudo da [spec 001](../../001-integracao-produtos-precos/contracts/events.md):
`eventType()` + `staticSchema<T>()`, sem Zod, com as regras de negócio nas
factories de domínio.

O que muda: existem agora **dois papéis distintos** de evento.

| Papel | Exemplo | O que faz |
|---|---|---|
| **Gatilho** | `venda/recebida` | dispara uma run nova |
| **Sinal** | `venda/nota.retornada` | **acorda** uma run que já está suspensa |

Um sinal não tem `triggers` apontando para ele. Ele existe para casar com um
`waitForEvent`.

---

## `venda/recebida` (gatilho)

```ts
interface VendaEventData {
  requestId: string
  callbackUrl: string
  vendaId: string          // duplicado do venda.Venda_Id, de propósito
  venda: VendaPayload      // shape idêntico ao payload HTTP
}
```

| Campo | Origem |
|---|---|
| `requestId` | Envelope, ou o próprio `Venda_Id`. Chave de idempotência. |
| `callbackUrl` | Envelope. Cada run sabe para onde reportar. |
| `vendaId` | `payload.Venda_Id`, elevado ao topo. |
| `venda` | `payload` do envelope, sem transformação. |

Consome: `integracao-venda`.

### Por que `vendaId` aparece duas vezes

O `match` do `waitForEvent` compara um caminho no `data` dos **dois** eventos, e
o retorno fiscal não carrega a venda inteira. Sem a chave no topo do payload não
existe expressão que correlacione os dois — `data.venda.Venda_Id` no gatilho não
tem contraparte no sinal — e a run ficaria esperando um sinal que nunca casa.

A duplicação é o preço de uma correlação que funciona.

---

## `venda/nota.retornada` (sinal)

```ts
interface RetornoFiscalEventData {
  vendaId: string
  nota: NotaFiscalPayload   // shape idêntico ao corpo do webhook
}
```

Publicado por `RegistrarRetornoFiscalUseCase`, a partir de
`POST /integracoes/vendas/nota-fiscal`. Não tem `requestId` nem `callbackUrl`:
não inicia workflow nenhum.

### O nome vem do use case

```ts
// application/use-cases/integrar-venda.usecase.ts
export const SINAL_RETORNO_FISCAL = 'venda/nota.retornada'

// presentation/inngest/events.ts
export const EVENTO_RETORNO_FISCAL = SINAL_RETORNO_FISCAL
```

Ver [ADR-010](../plan.md#adr-010--o-nome-do-sinal-mora-no-use-case-não-no-adaptador).
Um `waitForEvent` esperando um nome e um webhook publicando outro **compila** — e
o sintoma é uma run pendurada até o prazo. Importar a constante faz o compilador
impedir a classe de defeito mais cara deste workflow.

---

## A espera

```ts
// application: o quê e como correlacionar
steps.waitFor<RetornoFiscal>('aguardar-nota-fiscal', {
  sinal: SINAL_RETORNO_FISCAL,
  correlacaoPor: 'vendaId',
  prazo: '15m',
})

// presentation: como o motor entende isso
step.waitForEvent('aguardar-nota-fiscal', {
  event: 'venda/nota.retornada',
  match: 'data.vendaId',        // o prefixo `data.` é conhecimento do adaptador
  timeout: '15m',
})
```

| Situação | O que o motor devolve | O que o use case faz |
|---|---|---|
| Sinal correlacionado chega | o evento inteiro | segue com `evento.data` |
| Prazo esgota | **`null`** | `NOTA_FISCAL_NAO_RETORNOU`, sem baixar estoque |

`waitForEvent` **nunca lança**. É por isso que o port expõe `T | null` em vez de
exceção: a espera que estoura é caminho de negócio, não defeito.

O adaptador devolve `evento.data` pelado — `name`, `id` e `ts` são metadado de
transporte e não interessam a quem esperava.

---

## Configuração da função

```ts
client.createFunction(
  {
    id: 'integracao-venda',
    name: 'Integração de Venda',
    triggers: [vendaRecebida],
    retries: 3,
    idempotency: 'event.data.requestId',
    concurrency: { limit: 20 },
    onFailure: /* log estruturado */,
  },
  async ({ event, step, runId }) => { /* … */ }
)
```

| Opção | Valor | Por quê |
|---|---|---|
| `idempotency` | `event.data.requestId` | Que por default é o `Venda_Id`: o mesmo cupom não emite dois documentos. |
| `concurrency` | `{ limit: 20 }` | Mais alto que o de produtos: o gargalo é a espera, que não consome execução. Estrangular aqui só atrasa o cupom do próximo cliente na fila do caixa. |
| `retries` | `3` | 4 tentativas por passo, como nas demais. |

---

## Identificadores de passo

| Passo | Id | Estabilidade |
|---|---|---|
| Validação | `validar-venda` | Constante. |
| Persistência | `persistir-venda` | Constante. |
| Solicitação de emissão | `solicitar-nota-fiscal` | Constante. |
| **Espera** | `aguardar-nota-fiscal` | Constante — uma espera por run. |
| Registro do documento | `registrar-nota-fiscal` | Constante. |
| Baixa de estoque | `estoque:<NumeroItem>:<Sku>` | Chave de negócio + sequencial. |
| Callback | `callback-falhas` | Constante — uma notificação por run. |

O id da baixa leva o `NumeroItem` porque o mesmo SKU pode aparecer em duas linhas
do cupom, e isso é legítimo
([ADR-017](../plan.md#adr-017--um-passo-por-item-chaveado-pelo-numeroitem)). O
que **não** pode repetir é o `NumeroItem` — daí a INV-V08 ser erro de validação e
não algo deixado para o motor resolver em silêncio.
