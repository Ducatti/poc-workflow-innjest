# Contrato — Eventos Inngest

Fonte da verdade em código: `src/presentation/inngest/events.ts`.

SDK v4: não existe mais `EventSchemas` no cliente. Cada evento é declarado com
`eventType()`, que serve de trigger, de tipo do `event.data` no handler e de
fábrica tipada para o `send()`.

---

## Tipagem: `staticSchema`, não Zod

```ts
import { eventType, staticSchema } from 'inngest'

export const produtosRecebidos = eventType('integracao/produtos.recebidos', {
  schema: staticSchema<IntegracaoProdutosEventData>(),
})
```

`eventType` aceita qualquer schema Standard Schema (Zod, Valibot, ArkType). Aqui
usamos `staticSchema<T>()`, validação só em tempo de compilação, por dois motivos:

1. O repo já valida em runtime com TypeBox na borda HTTP. Adicionar Zod criaria
   uma segunda definição do mesmo contrato — dois lugares para esquecer de mudar.
2. As invariantes de negócio (NCM, origem, imagens) não são schema; moram nas
   factories de domínio, que o `validar` do workflow executa. Ver
   [domain-invariants.md](domain-invariants.md).

Consequência assumida: um evento publicado direto no Inngest (fora do nosso
endpoint) não passa pela validação de schema. Ele quebra no passo `validar` — de
forma não-retentável e com callback — e não no meio da integração. É o
comportamento desejado.

---

## `integracao/produtos.recebidos`

```ts
interface IntegracaoProdutosEventData {
  requestId: string
  callbackUrl: string
  artigos: ArtigoPayload[]   // shape idêntico ao payload HTTP
}
```

| Campo | Origem |
|---|---|
| `requestId` | Envelope, ou UUID gerado na ingestão. Chave de idempotência. |
| `callbackUrl` | Envelope. Fica no evento, não em config — cada run sabe para onde reportar. |
| `artigos` | `payload` do envelope, sem transformação. |

Consome: `integracao-produtos` (`src/presentation/inngest/functions/integracao-produtos.function.ts`).

---

## `integracao/precos.recebidos`

```ts
interface IntegracaoPrecosEventData {
  requestId: string
  callbackUrl: string
  precos: PrecoPayload[]
}
```

Consome: `integracao-precos`.

---

## Configuração das funções

```ts
client.createFunction(
  {
    id: 'integracao-produtos',
    name: 'Integração de Artigos/SKUs',
    triggers: [produtosRecebidos],
    retries: 3,
    idempotency: 'event.data.requestId',
    concurrency: { limit: 5 },
    onFailure: /* log estruturado */,
  },
  async ({ event, step, logger, runId }) => { /* ... */ }
)
```

| Opção | Valor | Por quê |
|---|---|---|
| `id` | `integracao-produtos` | Estável entre deploys — é a identidade da função no Inngest. |
| `triggers` | `[produtosRecebidos]` | v4: dentro da config, não como 2º argumento. |
| `retries` | `3` | 4 tentativas por passo. Default do SDK é 4 retries. |
| `idempotency` | `event.data.requestId` | RF-04. Janela de 24h. |
| `concurrency` | `{ limit: 5 }` | Protege o core de um lote grande. Demonstra a feature. |
| `onFailure` | log de erro | RF-24. Sem isso, falha após retries fica só na UI. |

Para `integracao-precos`, o mesmo com `concurrency: { limit: 10 }` — preço é
chamada única por item, mais leve.

---

## Identificadores de passo

Determinismo depende de id estável: o Inngest usa o id para memoizar. Id derivado
de `Date.now()`, índice de array reordenável ou UUID novo a cada tentativa
reexecuta o passo e refaz a chamada HTTP.

| Passo | Id | Estabilidade |
|---|---|---|
| Validação | `validar-payload` | Constante. |
| Artigo | `artigo:<Artigo_Sku>` | Chave de negócio. |
| SKU | `sku:<Artigo_Sku>:<Sku>` | Chave de negócio + pai (o mesmo `Sku` sob dois artigos não colide). |
| Preço | `preco:<PoliticaPreco_Codigo>:<Artigo_Sku>:<Sku ?? '_'>` | Chave composta da tabela. |
| Callback | `callback-falhas` | Constante — garante RF-23 (uma vez por run). |

Chave duplicada no payload produz id duplicado, o que o Inngest resolve
silenciosamente reusando o resultado do primeiro. Por isso a invariante
`INV-A07` (SKUs duplicados dentro do artigo) é erro de validação, não algo
deixado para o motor decidir.
