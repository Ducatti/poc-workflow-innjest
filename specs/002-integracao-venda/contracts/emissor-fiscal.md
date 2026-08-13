# Contrato — Emissor de documento fiscal

Fonte da verdade em código: `src/infrastructure/http/emissor-fiscal.gateway.ts`
e `src/infrastructure/http/mappers/emissor-request.mapper.ts`.

**Presumido**, não confirmado: premissas **P-10** a **P-12** da
[spec](../spec.md#8-premissas). O `fiscal-mock` implementa exatamente a premissa,
então a POC verifica o adaptador contra ela — não contra o emissor real.

---

## O contrato é assíncrono, e isso é o ponto

```
1.  app → emissor   POST /api/nfe/emitir      →  202 { Protocolo }
        (o passo do workflow termina aqui)

    … SEFAZ processando; a run fica SUSPENSA …

2.  emissor → app   POST <RetornoUrl>          →  202
        (o sinal acorda a run)
```

O passo `solicitar-nota-fiscal` termina quando o emissor **aceita**, não quando a
SEFAZ autoriza. Segurar uma conexão HTTP pelo tempo de autorização é o desenho
que esta POC existe para não repetir.

Por isso a resposta não traz a nota. Traz só o protocolo de **recebimento**, que
serve para rastrear a solicitação no emissor quando a autorização nunca chega.

---

## `POST /api/nfe/emitir`

### Headers

| Header | Valor |
|---|---|
| `content-type` | `application/json` |
| `x-api-key` | `FISCAL_API_KEY` (premissa P-12) |

A chave só existe no header. **Nunca** em log nem em mensagem de erro — mensagem
de erro vira corpo de callback, e callback vai para fora.

### Corpo

Um item por requisição (premissa P-10). Campo opcional ausente é **omitido**, não
enviado como `null`.

```json
{
  "Venda_Id": "VENDA-2026-0001",
  "Loja_Id": "LOJA-SP-01",
  "Pdv_Id": "PDV-03",
  "EmitidaEm": "2026-08-12T14:32:10",
  "RetornoUrl": "http://app:3000/integracoes/vendas/nota-fiscal",
  "ValorBruto": 179.70,
  "ValorDesconto": 9.90,
  "ValorTotal": 169.80,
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
      "ValorTotal": 149.90,
      "Ncm": "61091000",
      "Cfop": "5102",
      "UnidadeComercial": "UN",
      "CodigoEAN": "7891234567890"
    }
  ],
  "Pagamentos": [
    { "TipoPagamento": "03", "Forma": "CREDITO", "Valor": 100.00, "Parcelas": 2, "Bandeira": "VISA", "Autorizacao": "883421" },
    { "TipoPagamento": "01", "Forma": "DINHEIRO", "Valor": 69.80 }
  ]
}
```

### `RetornoUrl` vai no corpo

E não configurada no emissor: subir uma segunda instância (staging, réplica) não
deve exigir alteração no serviço fiscal. Vem de `FISCAL_RETORNO_URL`.

### `TipoPagamento`: a única tradução real do mapper

O domínio fala `CREDITO`; o layout da NFe 4.00 fala `03`. Nenhum dos dois
vocabulários deve vazar para o outro, então o mapper traduz — e manda os dois,
para o emissor poder auditar.

| Forma | `tPag` |
|---|---|
| `DINHEIRO` | `01` |
| `CHEQUE` | `02` |
| `CREDITO` | `03` |
| `DEBITO` | `04` |
| `VALE` | `05` |
| `PIX` | `17` |
| `OUTRO` | `99` |

Uma forma de pagamento nova é uma linha aqui e uma na lista fechada de
`FORMAS_PAGAMENTO` — e até isso ser feito, a venda é recusada na validação em vez
de virar documento fiscal inválido (premissa P-15).

### Resposta esperada

**202**

```json
{ "Protocolo": "ENV-000001-VENDA-2026-0001", "RecebidoEm": "2026-08-12T14:32:11.204Z" }
```

Corpo ausente ou ilegível **não** invalida o envio: a solicitação foi aceita, e
perder o protocolo é problema de rastreabilidade, não motivo para reenviar uma
nota que já está em processamento. O gateway devolve `'sem-protocolo'`.

### Tabela de erro

| Status | Erro de domínio | Retenta? |
|---|---|---|
| 5xx | `EMISSOR_INDISPONIVEL` | sim — 4 tentativas |
| 429 | `EMISSOR_INDISPONIVEL`, respeitando `Retry-After` | sim |
| 408 | `EMISSOR_INDISPONIVEL` | sim |
| demais 4xx | `EMISSOR_REJEITOU_EMISSAO` | **não** — 1 tentativa |
| timeout, DNS, conexão recusada | `EMISSOR_INDISPONIVEL` | sim |

Mesma política do core (spec 001), com códigos próprios: um alerta dizendo
`CORE_INDISPONIVEL` quando foi o emissor fiscal que caiu manda o plantão
investigar o sistema errado.

---

## O retorno: `POST <RetornoUrl>`

Contrato completo em [http-api.md](http-api.md#post-integracoesvendasnota-fiscal).
Do lado do emissor, o essencial:

- método `POST`, JSON, sem autenticação nesta fase (premissa **P-13**);
- `Venda_Id` **precisa** ser o mesmo da solicitação — é a correlação;
- `202` significa "aceito e publicado", não "processado".

---

## O `fiscal-mock`

`docker/fiscal-mock/`, Node puro, zero dependência, fora de `src/`.

Implementa as duas pernas e **gera uma chave de acesso com DV válido** (módulo 11
sobre `cUF|AAMM|CNPJ|mod|serie|nNF|tpEmis|cNF`), no layout oficial de 44 dígitos.
Isso importa: uma chave com DV errado seria rejeitada por qualquer validador de
verdade, e a POC deveria ser trocável pelo emissor real sem mexer no consumidor.

Também monta um XML no formato de
[docs/exemplo-nota-fiscal.xml](../../../docs/exemplo-nota-fiscal.xml), com os
itens e pagamentos da venda. Não é assinado nem completo — não há certificado e
nem intenção de emitir documento válido. Serve para exercitar o campo `Xml`, que
trafega no evento, é persistido e nunca é interpretado por nós.

### Gatilhos por prefixo de `Venda_Id`

| Prefixo | Perna 1 | Perna 2 | Cenário |
|---|---|---|---|
| `FAIL-` | **500** | — | `EMISSOR_INDISPONIVEL`, 4 tentativas (CA-28) |
| `REJECT-` | **422** | — | `EMISSOR_REJEITOU_EMISSAO`, 1 tentativa |
| `DENEGAR-` | 202 | `REJEITADA` (`cStat` 539) | rejeição da SEFAZ (CA-22) |
| `SUMIR-` | 202 | **nunca acontece** | prazo esgota (CA-27) |
| qualquer outro | 202 | `AUTORIZADA` | caminho feliz (CA-24) |

### Variáveis

| Env | Default | Para quê |
|---|---|---|
| `FISCAL_API_KEY` | `dev-key` | valida o header |
| `FISCAL_MOCK_DELAY_MS` | `3000` | quanto a "SEFAZ" demora — é a janela em que a run fica suspensa |
| `FISCAL_MOCK_XML` | ligado | `0` desliga o XML no retorno |

Suba o `FISCAL_MOCK_DELAY_MS` para acompanhar o passo `aguardar-nota-fiscal` com
calma no painel.

### Rotas de apoio

```
GET    /_notas    # o que foi emitido e devolvido, com o status HTTP do webhook
DELETE /_notas    # limpa
GET    /health
```
