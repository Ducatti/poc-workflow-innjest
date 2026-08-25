# Contrato — HTTP (venda)

Fonte da verdade em código: `src/presentation/http/schemas/venda.schemas.ts`.
Renderizado em `/docs`.

```
POST /integracoes/vendas              # cupom do PDV      -> 202
POST /integracoes/vendas/nota-fiscal  # webhook do emissor -> 202
```

Os dois respondem `202`, por motivos diferentes:

- `/vendas` porque nada foi persistido nem emitido ainda;
- `/vendas/nota-fiscal` porque o retorno foi **aceito e publicado**, não porque a
  run já processou. Um `200` sugeriria que o estoque já baixou, e o emissor
  desistiria de retentar cedo demais se falhássemos depois.

---

## `POST /integracoes/vendas`

### Envelope

```jsonc
{
  "requestId": "opcional — default: o próprio Venda_Id",
  "callbackUrl": "https://pdv.exemplo.com/hooks/venda",
  "payload": { /* a venda */ }
}
```

> **`requestId` funciona diferente aqui.** Na ingestão de produtos, ausente vira
> UUID novo e cada envio é uma integração nova. Numa venda isso emitiria **dois**
> documentos fiscais e baixaria o estoque em dobro, então o default é o
> `Venda_Id`. Reenviar o mesmo cupom dentro de 24h devolve `202` e **não**
> reprocessa. Informe um `requestId` explícito só para reprocessar de propósito.

### Corpo do `payload`

| Campo | Tipo | Obrigatório |
|---|---|---|
| `Venda_Id` | string (1–60) | **sim** |
| `Loja_Id` | string | **sim** |
| `Pdv_Id` | string | **sim** |
| `EmitidaEm` | string ISO | **sim** |
| `Itens` | array (≥ 1) | **sim** |
| `Pagamentos` | array (≥ 1) | **sim** |
| `Cliente` | `{ Documento?, Nome? }` | não |
| `Observacao` | string | não |

**`Itens[]`**

| Campo | Tipo | Obrigatório |
|---|---|---|
| `NumeroItem` | inteiro ≥ 1, único na venda | **sim** |
| `Sku` | string | **sim** |
| `Artigo_Sku` | string | **sim** |
| `Descricao` | string | **sim** |
| `Quantidade` | número > 0 | **sim** |
| `ValorUnitario` | número > 0 | **sim** |
| `ValorDesconto` | número ≥ 0 | não (default 0) |
| `Ncm`, `Cfop`, `UnidadeComercial`, `CodigoEAN` | string | não |

**`Pagamentos[]`**

| Campo | Tipo | Obrigatório |
|---|---|---|
| `Forma` | `DINHEIRO` \| `CHEQUE` \| `CREDITO` \| `DEBITO` \| `VALE` \| `PIX` \| `OUTRO` | **sim** |
| `Valor` | número > 0 | **sim** |
| `Parcelas` | inteiro ≥ 1 | não |
| `Autorizacao`, `Bandeira` | string | não |

**Não existe campo de total.** Ele é derivado dos itens
([ADR-011](../plan.md#adr-011--totais-derivados-dos-itens-conferidos-contra-os-pagamentos)),
e a soma dos pagamentos precisa fechar com ele — com um centavo de tolerância.

### Exemplo

```json
{
  "callbackUrl": "http://callback-mock:8081/callback",
  "payload": {
    "Venda_Id": "VENDA-2026-0001",
    "Loja_Id": "LOJA-SP-01",
    "Pdv_Id": "PDV-03",
    "EmitidaEm": "2026-08-12T14:32:10",
    "Cliente": { "Documento": "34475634008", "Nome": "Consumidor" },
    "Itens": [
      {
        "NumeroItem": 1,
        "Sku": "SKU-001-PRETO-M",
        "Artigo_Sku": "SKU-001",
        "Descricao": "Camiseta Básica Algodão Preto M",
        "Quantidade": 2,
        "ValorUnitario": 79.90,
        "ValorDesconto": 9.90,
        "Ncm": "61091000",
        "Cfop": "5102",
        "UnidadeComercial": "UN",
        "CodigoEAN": "7891234567890"
      },
      {
        "NumeroItem": 2,
        "Sku": "SKU-002-UNICO",
        "Artigo_Sku": "SKU-002",
        "Descricao": "Produto Mínimo",
        "Quantidade": 1,
        "ValorUnitario": 19.90
      }
    ],
    "Pagamentos": [
      { "Forma": "CREDITO", "Valor": 100.00, "Parcelas": 2, "Bandeira": "VISA", "Autorizacao": "883421" },
      { "Forma": "DINHEIRO", "Valor": 69.80 }
    ]
  }
}
```

A conta que a INV-V19 confere: `2 × 79,90 − 9,90 = 149,90`, mais `19,90`, dá
`169,80` = `100,00 + 69,80`.

### Respostas

**202**

```json
{
  "data": {
    "requestId": "VENDA-2026-0001",
    "eventId": "01J...",
    "vendaId": "VENDA-2026-0001",
    "itens": 2
  }
}
```

**400** — schema violado. Corpo no formato padrão de erro do repo.

---

## `POST /integracoes/vendas/nota-fiscal`

Webhook chamado pelo emissor quando a SEFAZ responde. **Não inicia workflow
nenhum**: publica o sinal que reacorda a run suspensa daquela venda,
correlacionada por `Venda_Id`.

### Corpo

| Campo | Tipo | Obrigatório |
|---|---|---|
| `Venda_Id` | string | **sim** |
| `Status` | `AUTORIZADA` \| `REJEITADA` | **sim** |
| `ChaveAcesso` | string de 44 dígitos, ou `null` | quando `AUTORIZADA` |
| `Protocolo` | string ou `null` | quando `AUTORIZADA` |
| `Motivo` | string ou `null` | quando `REJEITADA` |
| `Modelo` | 55 ou 65 | não |
| `Serie`, `Numero` | inteiro ≥ 0 | não |
| `AutorizadaEm` | string ISO ou `null` | não |
| `CodigoStatus` | string (`cStat`) | não |
| `QrCode`, `UrlConsulta` | string | não |
| `Xml` | string | não |

As obrigatoriedades condicionais **não** estão no schema TypeBox, e sim nas
invariantes ([INV-N03 a INV-N05](domain-invariants.md)). Expressá-las como
`anyOf` produziria uma mensagem de erro ilegível para quem integra; expressá-las
na factory produz `ChaveAcesso é obrigatória quando a nota está AUTORIZADA`.

### Exemplos

**Autorizada**

```json
{
  "Venda_Id": "VENDA-2026-0001",
  "Status": "AUTORIZADA",
  "ChaveAcesso": "35260607870440001110650300000000021000001943",
  "Protocolo": "135260000123456",
  "Modelo": 65,
  "Serie": 30,
  "Numero": 2,
  "AutorizadaEm": "2026-08-12T14:32:18-03:00",
  "CodigoStatus": "100"
}
```

**Rejeitada**

```json
{
  "Venda_Id": "VENDA-2026-0001",
  "Status": "REJEITADA",
  "CodigoStatus": "539",
  "Motivo": "Duplicidade de NF-e com diferença na chave de acesso"
}
```

### Respostas

**202**

```json
{ "data": { "vendaId": "VENDA-2026-0001", "status": "AUTORIZADA", "eventId": "01J..." } }
```

**400** — schema ou invariante violada. O sinal **não** é publicado: um retorno
malformado precisa voltar para quem tem a informação de corrigi-lo, em vez de
acordar a run e falhar longe da causa.

### Segurança

Sem autenticação nesta fase (premissa **P-13**). Em produção, exigir assinatura
HMAC ou mTLS — sem isso, qualquer um "autoriza" uma venda e dispara baixa de
estoque. A conferência de `Venda_Id` cruzado (RF-51) limita o estrago, não o
elimina.

---

## Relatório de callback

Mesmo contrato da [spec 001](../../001-integracao-produtos-precos/contracts/callback.md),
com `tipo: "VENDA"` e três tipos de item novos.

```jsonc
{
  "requestId": "VENDA-2026-0001",
  "runId": "01J...",
  "tipo": "VENDA",
  "status": "PARCIAL",
  "recebidos": 4,          // persistir + nota + 1 por item
  "integrados": 2,
  "ocorridoEm": "2026-08-12T14:35:02.410Z",
  "falhas": [
    {
      "tipo": "NOTA_FISCAL",
      "chave": "VENDA-2026-0001",
      "code": "NOTA_FISCAL_REJEITADA",
      "mensagem": "Nota fiscal da venda VENDA-2026-0001 rejeitada (539): Duplicidade…"
    },
    {
      "tipo": "ITEM",
      "chave": "SKU-001-PRETO-M",
      "numeroItem": 1,
      "code": "NOTA_FISCAL_NAO_EMITIDA",
      "mensagem": "Estoque não baixado: a venda … não tem documento fiscal autorizado (…)"
    }
  ]
}
```

| Campo | Novidade |
|---|---|
| `tipo` | aceita `VENDA` |
| `falhas[].tipo` | aceita `VENDA`, `ITEM`, `NOTA_FISCAL` |
| `falhas[].numeroItem` | presente quando `tipo === "ITEM"` — sem ele, dois itens do mesmo SKU ficam indistinguíveis |

`recebidos` conta as **etapas de negócio**: persistir a venda (1), obter o
documento (1) e baixar cada item (n).

O `callback-mock` valida essas regras e expõe o veredito em `contratoOk`.
