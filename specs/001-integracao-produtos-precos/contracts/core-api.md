# Contrato — API core (`/api/IntegracaoProduto/*`)

> ⚠️ Este contrato é **presumido** (premissas P-01 a P-05 do [spec.md](../spec.md#8-premissas)).
> O core-mock implementa exatamente o que está aqui, então a POC verifica o
> adapter contra a premissa, não contra o core real. Confirmar antes do go-live.

Fonte da verdade em código: `src/infrastructure/http/core.gateway.ts` e
`src/infrastructure/http/mappers/core-request.mapper.ts`.

---

## Configuração

| Env | Default (compose) | Uso |
|---|---|---|
| `CORE_BASE_URL` | `http://core-mock:8080` | Base das três rotas. Trocar para apontar ao core real (RF-27). |
| `CORE_API_KEY` | `dev-key` | Enviado em `X-API-Key`. Nunca logado (RNF-07). |
| `CORE_TIMEOUT_MS` | `10000` | `AbortSignal.timeout`. Sem isso a chamada pendura e o passo só morre no timeout do Inngest. |

---

## `POST /api/IntegracaoProduto/Artigo`

Integra **um** artigo. O array `Skus` é removido — os SKUs vão na rota própria.

```http
POST /api/IntegracaoProduto/Artigo
Content-Type: application/json
X-API-Key: dev-key
```

```json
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
  "Peso": 0.25,
  "Altura": 2,
  "Largura": 20,
  "Comprimento": 30,
  "Html": "<p>Descrição rica do produto</p>",
  "AvaliacaoNota": 4.5,
  "AvaliacaoQuantidade": 120,
  "Desativacao": null,
  "Custo": 19.9,
  "Tags": [
    { "Descricao": "Cor", "Valor": "Preto" },
    { "Descricao": "Tamanho", "Valor": "M" }
  ]
}
```

Campos opcionais ausentes são **omitidos**, não enviados como `null` — enviar
`null` onde o cliente não mandou nada é inventar dado. `Desativacao: null` só
aparece se o cliente mandou `null` explícito.

## `POST /api/IntegracaoProduto/SKU`

Integra **um** SKU. `Artigo_Sku` é acrescentado pelo mapper a partir do artigo
pai — no payload do cliente o SKU está aninhado e não carrega a referência.

```json
{
  "Artigo_Sku": "SKU-001",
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
```

## `POST /api/IntegracaoProduto/Preco`

Integra **um** registro de preço, no formato original do payload.

```json
{
  "PoliticaPreco_Codigo": 1,
  "PoliticaPreco_Nome": "Tabela Varejo",
  "Artigo_Sku": "SKU-001",
  "Sku": null,
  "Vigencia": "2026-08-01T00:00:00",
  "PrecoVista": 79.9,
  "PrecoPrazo": 89.9,
  "PrecoAnterior": 99.9,
  "Condicao": "Novo"
}
```

---

## Tradução de resposta → erro de domínio

Esta tabela é o coração do RF-17/RF-18/RF-19 e mora inteira no
`core.gateway.ts`. É a decisão que faz o retry do Inngest valer a pena — sem ela,
ou tudo retenta (e um 422 queima 4 tentativas) ou nada retenta (e um deploy do
core derruba o lote).

| Resposta do core | Erro de domínio | Retentável | Racional |
|---|---|---|---|
| `2xx` | — | — | Sucesso. Corpo é ignorado. |
| `408`, `429`, `5xx` | `CoreIndisponivelError` | **sim** | Condição transitória. |
| `4xx` (exceto 408/429) | `CoreRejeitouIntegracaoError` | **não** | O payload não melhora sozinho. |
| Timeout / `ECONNREFUSED` / DNS | `CoreIndisponivelError` | **sim** | Nem chegou ao core. |
| `2xx` com corpo ilegível | — | — | Sucesso. Não parseamos o corpo. |

`429` com header `Retry-After` (segundos ou HTTP-date) propaga o valor no erro,
e o adapter do Inngest converte em `RetryAfterError` (RF-19). Sem o header, cai
no backoff padrão.

Mensagem de erro: `<status> <statusText> — <corpo truncado em 500 chars>`. O corpo
entra truncado porque um core que devolve HTML de erro de 200KB não deve virar log
de 200KB.

---

## Core-mock

`docker/core-mock/server.mjs` — `node:http`, zero dependências, fora de `src/`
(não conta na cobertura e não é parte da aplicação).

| Comportamento | Regra |
|---|---|
| Sucesso | `200 { "ok": true, "recebido": <chave> }` |
| Falha 5xx forçada | Chave contém `FAIL-` → `500 { "message": "falha simulada" }` |
| Falha 4xx forçada | Chave contém `REJECT-` → `422 { "message": "payload rejeitado" }` |
| Rate limit forçado | Chave contém `THROTTLE-` → `429` + `Retry-After: 5` |
| Autenticação | `X-API-Key` diferente de `CORE_API_KEY` → `401` |
| Latência | `CORE_MOCK_DELAY_MS` (default `0`) |
| Lote | Corpo em array → `400`: a premissa é um item por requisição, e recusar em voz alta é melhor do que aceitar em silêncio |
| Auditoria | `GET /_requests` devolve o que recebeu; `DELETE` limpa |

"Chave" é `Artigo_Sku` em `/Artigo`, `Sku` em `/SKU` e a chave composta em `/Preco`.

Os gatilhos por prefixo são o que torna CA-04, CA-06 e CA-07 reproduzíveis sem
mexer em código: basta mandar um SKU chamado `FAIL-001` no payload.

O core-mock é **só o core**. Quem recebe o callback do cliente é o `callback-mock`,
documentado em [callback.md](callback.md#cliente-falso-callback-mock) — papéis
opostos em serviços separados.
