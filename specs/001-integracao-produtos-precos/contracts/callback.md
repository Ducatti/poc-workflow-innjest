# Contrato — Callback de erro para o cliente

Fonte da verdade em código:
`src/infrastructure/http/client-callback.gateway.ts` +
`src/domain/entities/integracao-resultado.ts`.

O callback acontece **somente quando há falha** (RF-21, RF-22). Run limpa não gera
requisição — evita que o cliente precise distinguir "deu tudo certo" de "chegou
notificação de nada".

---

## Requisição

```http
POST {callbackUrl}
Content-Type: application/json
User-Agent: poc-workflow-inngest/1.0
```

```json
{
  "requestId": "8f1c2d3e-4a5b-6c7d-8e9f-0a1b2c3d4e5f",
  "runId": "01J8ZQXK3MWZ9V7T2R5Y8N4P6C",
  "tipo": "ARTIGO_SKU",
  "status": "PARCIAL",
  "recebidos": 3,
  "integrados": 2,
  "falhas": [
    {
      "tipo": "SKU",
      "chave": "FAIL-001-PRETO-M",
      "artigoSku": "SKU-001",
      "code": "CORE_INDISPONIVEL",
      "mensagem": "500 Internal Server Error — {\"message\":\"falha simulada\"}"
    }
  ],
  "ocorridoEm": "2026-08-07T14:32:10.482Z"
}
```

| Campo | Tipo | Descrição |
|---|---|---|
| `requestId` | string | O mesmo devolvido no 202. Correlaciona com o envio original. |
| `runId` | string | Id da run no Inngest. Colar na UI abre o trace completo. |
| `tipo` | `ARTIGO_SKU` \| `PRECO` | Qual integração. |
| `status` | `PARCIAL` \| `FALHA` | `FALHA` quando `integrados == 0`; `PARCIAL` quando houve sucesso e falha. |
| `recebidos` | integer | Total de itens integráveis do lote (artigos + SKUs, ou registros de preço). |
| `integrados` | integer | Quantos foram aceitos pelo core. |
| `falhas` | array | Uma entrada por item que falhou. Nunca vazio. |
| `ocorridoEm` | string ISO-8601 | Instante de montagem do relatório. |

### Item de `falhas`

| Campo | Tipo | Descrição |
|---|---|---|
| `tipo` | `ARTIGO` \| `SKU` \| `PRECO` | Em que rota do core falhou. |
| `chave` | string | `Artigo_Sku`, `Sku` ou a chave composta do preço. |
| `artigoSku` | string? | Presente em `tipo: "SKU"` — o artigo pai. |
| `code` | string | Código do erro de domínio (tabela abaixo). |
| `mensagem` | string | Texto legível. Sem segredo, sem stack (RNF-07). |

`recebidos` conta artigos **e** SKUs em `ARTIGO_SKU`, porque a unidade de
integração é o item, não o artigo: um lote de 2 artigos com 3 SKUs cada tem
`recebidos: 8`.

---

## Códigos de erro

| `code` | Origem | Significado para o cliente |
|---|---|---|
| `ARTIGO_INVALIDO` | validação de domínio | O artigo não passou nas invariantes. Corrigir e reenviar. |
| `SKU_INVALIDO` | validação de domínio | Idem, no SKU. |
| `PRECO_INVALIDO` | validação de domínio | Idem, no registro de preço. |
| `CORE_REJEITOU_INTEGRACAO` | core, 4xx | O core recusou o item. Ver `mensagem`. Reenvio idêntico falha igual. |
| `CORE_INDISPONIVEL` | core, 5xx/429/timeout | Já foram feitas 4 tentativas. Reenviar mais tarde é válido. |
| `ARTIGO_PAI_FALHOU` | orquestração | Os SKUs não foram tentados porque o artigo falhou (RF-11). |

`ARTIGO_PAI_FALHOU` existe para o cliente não concluir que o SKU foi rejeitado
pelo core. Ele não chegou a ser enviado — e a causa raiz é a falha do artigo, que
está na mesma lista.

### Códigos que o cliente nunca vê neste relatório

`CALLBACK_INDISPONIVEL` (o callback não respondeu: 5xx, timeout, DNS, conexão
recusada) e `CALLBACK_REJEITADO` (respondeu 4xx) descrevem a falha **de entregar
este relatório** — por definição, não chegam dentro dele. Aparecem no painel do
Inngest e no log da aplicação.

Existem separados dos `CORE_*` porque a política de retry é a mesma, mas o
diagnóstico não é: um erro dizendo `CORE_INDISPONIVEL` quando foi o callback do
cliente que caiu manda o plantão investigar um core saudável.

---

## Cenário de payload inválido (RF-08)

Validação é passo único e falha inteira: nenhum item foi integrado, então
`status: "FALHA"` e `integrados: 0`.

```json
{
  "requestId": "8f1c...",
  "runId": "01J8...",
  "tipo": "ARTIGO_SKU",
  "status": "FALHA",
  "recebidos": 2,
  "integrados": 0,
  "falhas": [
    {
      "tipo": "ARTIGO",
      "chave": "SKU-002",
      "code": "ARTIGO_INVALIDO",
      "mensagem": "Ncm deve ter 8 dígitos numéricos"
    }
  ],
  "ocorridoEm": "2026-08-07T14:32:10.482Z"
}
```

---

## Semântica de entrega

| Aspecto | Comportamento |
|---|---|
| Passo | `step.run('callback-falhas', …)` — memoizado, uma vez por run (RF-23). |
| Retry | 3 retentativas, mesma política dos outros passos. |
| Sucesso | Qualquer `2xx`. Corpo da resposta ignorado. |
| `4xx` | Não-retentável (`CALLBACK_REJEITADO`) — a URL ou o formato está errado. |
| `5xx` / timeout / DNS | Retentável (`CALLBACK_INDISPONIVEL`). |
| Exaustão | A run é marcada como falha (RF-24) e o `onFailure` da função registra log de erro com `requestId` e `runId`. |
| Timeout | `CALLBACK_TIMEOUT_MS`, default `10000`. |
| Autenticação | Nenhuma (premissa P-09). Adicionar header assinado é extensão natural. |

Entrega é **at-least-once**: se o callback responde 200 mas a resposta se perde, a
retentativa reenvia. O cliente deve deduplicar por `requestId` + `runId`.

---

## Cliente falso (`callback-mock`)

`docker/callback-mock/server.mjs` — `node:http`, zero dependência, fora de `src/`.
Serviço próprio, separado do `core-mock`: um é o **destino** da integração, o outro
é quem **originou** o payload e quer saber o que falhou. Juntos, davam a impressão
de que o core recebe o callback do cliente.

| Rota | Resposta | Para que serve |
|---|---|---|
| `POST /callback` | `200 { "ok": true }` | caminho felizes; guarda o relatório |
| `POST /callback-fail` | `500` | retentável: 4 tentativas e run vermelha (CA-11) |
| `POST /callback-reject` | `400` | não-retentável: 1 tentativa, `CALLBACK_REJEITADO` |
| `GET /_callbacks[?requestId=]` | `{ total, contratoOk, callbacks }` | auditoria |
| `DELETE /_callbacks` | limpa | entre cenários |
| `GET /health` | `200` | healthcheck do compose |

`CALLBACK_MOCK_DELAY_MS` atrasa toda resposta — suba acima de
`CALLBACK_TIMEOUT_MS` do app para exercitar o caminho de timeout.

### Verificação de contrato

Cada callback recebido é conferido contra as tabelas acima e registrado com
`contratoOk` e `problemas[]`. Checa presença e tipo dos campos obrigatórios, os
valores de `tipo`/`status`, `ocorridoEm` como data ISO, `falhas` não vazio,
`artigoSku` presente quando `tipo: "SKU"`, e a coerência entre `status` e
`integrados` (0 ⇒ `FALHA`).

Isso faz a demo validar o relatório **da perspectiva de quem consome**, não só da
de quem envia: um campo renomeado no presenter aparece como `contratoOk: false` em
vez de passar batido.
