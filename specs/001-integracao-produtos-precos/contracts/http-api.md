# Contrato — API HTTP de ingestão

Fonte da verdade em código: `src/presentation/http/schemas/integracao.schemas.ts`
(TypeBox). Este documento é a versão legível; se divergirem, o TypeBox ganha —
ele é o que o Fastify valida e o que alimenta o OpenAPI em `/docs`.

---

## Envelope

Os dois endpoints compartilham o mesmo envelope. O `payload` é exatamente o array
que o cliente já produz hoje, sem alteração; o que se acrescenta é o metadado de
integração ao redor dele.

```jsonc
{
  "requestId": "8f1c...",              // opcional — gerado se ausente
  "callbackUrl": "https://cliente.exemplo.com/hooks/integracao",
  "payload": [ /* ... */ ]             // mínimo 1 item
}
```

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `requestId` | string | não | 1–128 chars. Chave de idempotência (24h). Gerado como UUID v4 se ausente. |
| `callbackUrl` | string | **sim** | URL absoluta `http`/`https`. |
| `payload` | array | **sim** | `minItems: 1`. |

`callbackUrl` é obrigatório mesmo que a run termine sem falhas: o cliente declara
para onde reportar antes de saber se vai haver o que reportar.

### `requestId` e idempotência — o que isto significa na prática

Reenviar o **mesmo** `requestId` dentro de 24h devolve `202` mas **não reprocessa**
o lote. Duas consequências que valem estar escritas:

1. **O 202 não distingue os dois casos.** O evento foi aceito nas duas vezes; a
   deduplicação acontece depois, na entrada do workflow. Quem quiser confirmar se
   houve execução olha o painel do Inngest — evento sem run aparece com
   *Functions triggered: —*. Não é falha de trigger.
2. **A garantia só existe se o cliente mandar a chave.** Sem `requestId`, o sistema
   gera um UUID — então um cliente que reenvia por timeout de rede **sem** informar
   a chave produz uma segunda integração. Isso é inerente (não se deduplica o que
   não se identifica), mas é a pegadinha que aparece em produção: quem precisa de
   retry seguro tem de gerar o `requestId` no lado dele e repetir na retentativa.

Por isso o exemplo publicado no `/docs` **omite** `requestId`: com valor fixo, o
"Try it out" rodaria uma vez e depois pareceria quebrado.

---

## `POST /integracoes/produtos`

Enfileira a integração de artigos e SKUs (UC-01).

### Requisição

```http
POST /integracoes/produtos HTTP/1.1
Content-Type: application/json
```

```json
{
  "callbackUrl": "https://cliente.exemplo.com/hooks/integracao",
  "payload": [
    {
      "Artigo_Sku": "SKU-001",
      "Descricao": "Camiseta Básica Algodão",
      "DescricaoSite": "Camiseta Básica",
      "DescritivoSite": "Camiseta 100% algodão, gola redonda",
      "Ncm": "61091000",
      "Unidade": "UN",
      "OrigemMercadoria": 0,
      "Vitrine1_Descricao": "Vestuário",
      "Vitrine2_Descricao": "Camisetas",
      "Vitrine3_Descricao": "Masculino",
      "Vitrine4_Descricao": "",
      "Marca": "WizosWear",
      "Peso": 0.250,
      "Altura": 2.0,
      "Largura": 20.0,
      "Comprimento": 30.0,
      "Html": "<p>Descrição rica do produto</p>",
      "AvaliacaoNota": 4.5,
      "AvaliacaoQuantidade": 120,
      "Desativacao": null,
      "Custo": 19.90,
      "Tags": [
        { "Descricao": "Cor", "Valor": "Preto" },
        { "Descricao": "Tamanho", "Valor": "M" }
      ],
      "Skus": [
        {
          "Sku": "SKU-001-PRETO-M",
          "Sku_Pai": "SKU-001-PRETO",
          "CodigoEcommerce": "ECOM-001-PRETO-M",
          "Cor": "Preto",
          "CorSecundaria": "",
          "Tamanho": "M",
          "DescricaoFiscal": "Camiseta Básica Algodão Preto M",
          "CodigoEAN": "7891234567890",
          "CodigoEANTributavel": "7891234567890",
          "CorHexadecimal": "#000000",
          "CorHexadecimalSecundaria": "",
          "Inclusao": "2026-07-20T00:00:00",
          "Desativacao": null,
          "Imagens": [
            { "Ordem": 1, "url": "https://cdn.exemplo.com/sku-001-preto-m/1.jpg" },
            { "Ordem": 2, "url": "https://cdn.exemplo.com/sku-001-preto-m/2.jpg" }
          ]
        }
      ]
    }
  ]
}
```

### Schema do artigo

`Desativacao` é `Type.Union([Type.String(), Type.Null()])` — o exemplo do prompt
manda `null` explícito, então nulo é valor válido e não "ausente".

| Campo | Tipo | Obrigatório |
|---|---|---|
| `Artigo_Sku` | string | **sim** |
| `Descricao` | string | **sim** |
| `Ncm` | string | **sim** |
| `OrigemMercadoria` | integer | **sim** |
| `Tags` | `{ Descricao, Valor }[]` | **sim** (pode ser `[]`) |
| `Skus` | `Sku[]` | **sim** (`minItems: 1`) |
| `DescricaoSite`, `DescritivoSite`, `Unidade`, `Marca`, `Html` | string | não |
| `Vitrine1_Descricao` … `Vitrine4_Descricao` | string | não |
| `Peso`, `Altura`, `Largura`, `Comprimento`, `Custo` | number | não |
| `AvaliacaoNota` | number | não |
| `AvaliacaoQuantidade` | integer | não |
| `Desativacao` | string \| null | não |

### Schema do SKU

| Campo | Tipo | Obrigatório |
|---|---|---|
| `Sku` | string | **sim** |
| `Imagens` | `{ Ordem: integer, url: string }[]` | **sim** (pode ser `[]`) |
| `Sku_Pai`, `CodigoEcommerce`, `Cor`, `CorSecundaria`, `Tamanho` | string | não |
| `DescricaoFiscal`, `CodigoEAN`, `CodigoEANTributavel` | string | não |
| `CorHexadecimal`, `CorHexadecimalSecundaria` | string | não |
| `Inclusao`, `Desativacao` | string \| null | não |

### Resposta 202

```json
{
  "data": {
    "requestId": "8f1c2d3e-4a5b-6c7d-8e9f-0a1b2c3d4e5f",
    "eventId": "01J8ZQXK3MWZ9V7T2R5Y8N4P6C",
    "artigos": 2,
    "skus": 2
  }
}
```

`202` e não `200`: nada foi integrado ainda. `artigos`/`skus` são a contagem
recebida, para o cliente conferir que o lote chegou inteiro.

### Resposta 400

```json
{
  "error": {
    "statusCode": 400,
    "message": "body/payload/0 must have required property 'Artigo_Sku'"
  }
}
```

Mesmo envelope de erro já usado pelo template (`ErrorResponseSchema`).

---

## `POST /integracoes/precos`

Enfileira a integração de tabela de preços (UC-02).

### Requisição

```json
{
  "callbackUrl": "https://cliente.exemplo.com/hooks/integracao",
  "payload": [
    {
      "PoliticaPreco_Codigo": 1,
      "PoliticaPreco_Nome": "Tabela Varejo",
      "Artigo_Sku": "SKU-001",
      "Sku": null,
      "Vigencia": "2026-08-01T00:00:00",
      "PrecoVista": 79.90,
      "PrecoPrazo": 89.90,
      "PrecoAnterior": 99.90,
      "Condicao": "Novo"
    }
  ]
}
```

| Campo | Tipo | Obrigatório |
|---|---|---|
| `PoliticaPreco_Codigo` | integer | **sim** |
| `Artigo_Sku` | string | **sim** |
| `Vigencia` | string | **sim** |
| `PrecoVista` | number | **sim** |
| `PoliticaPreco_Nome` | string | não |
| `Sku` | string \| null | não |
| `PrecoPrazo`, `PrecoAnterior` | number | não |
| `Condicao` | string | não |

`Sku: null` significa preço no nível do artigo, valendo para todos os SKUs.

### Resposta 202

```json
{
  "data": {
    "requestId": "8f1c2d3e-4a5b-6c7d-8e9f-0a1b2c3d4e5f",
    "eventId": "01J8ZQXK3MWZ9V7T2R5Y8N4P6C",
    "precos": 1
  }
}
```

---

## `GET /health` e `GET /health/ready`

`/health` é liveness: responde 200 se o processo está de pé, sem tocar em
dependência nenhuma. Já existe no template e não muda.

`/health/ready` é novo — readiness, com o ping do Postgres:

```json
{ "status": "ok", "checks": { "postgres": "up" } }
```

```json
{ "status": "degraded", "checks": { "postgres": "down" } }
```

`200` no primeiro caso, `503` no segundo. A separação existe porque um orquestrador
que mata o container por causa de banco fora do ar transforma indisponibilidade de
dependência em indisponibilidade da aplicação.

---

## `GET|POST|PUT /api/inngest`

Endpoint do handler do Inngest (`serve()` de `inngest/fastify`). Não é contrato
público: o Inngest usa `PUT` para sincronizar funções, `POST` para executar passos
e `GET` para metadados em dev. Fora do OpenAPI.
