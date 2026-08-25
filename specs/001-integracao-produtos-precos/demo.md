# Demo 001 — Roteiro de aceite manual

Os critérios que só se verificam com o stack de pé. Os automatizados estão na
suíte (`npm run check`); a tabela completa em [spec.md](spec.md#6-critérios-de-aceite).

```bash
docker compose up -d --build
```

| Serviço | URL |
|---|---|
| API + OpenAPI | http://localhost:3000/docs |
| Painel do Inngest | http://localhost:8288 |
| Auditoria do core falso | http://localhost:8080/_requests |
| Callbacks recebidos | http://localhost:8081/_callbacks |

Os dois lados da integração têm serviço próprio, porque são papéis opostos:

| | Papel | Rotas |
|---|---|---|
| `core-mock` | **destino** da integração | os três `/api/IntegracaoProduto/*`; falha por prefixo de chave (`FAIL-`, `REJECT-`, `THROTTLE-`) |
| `callback-mock` | **cliente** que originou o payload | `POST /callback` (200), `/callback-fail` (500 → retenta), `/callback-reject` (400 → não retenta) |

O `callback-mock` também **confere o relatório contra o contrato** de
[callback.md](contracts/callback.md) e expõe o veredito em `contratoOk` — então a
demo valida o corpo da perspectiva de quem consome, não só da de quem envia.

> Dentro do compose as URLs são `http://core-mock:8080/...` e
> `http://callback-mock:8081/...` (DNS interno). `localhost` ali é o próprio
> container do app.

---

## Preparação

```bash
# 5 serviços de pé, com postgres, core e callback saudáveis
docker compose ps

# liveness e readiness
curl -s localhost:3000/health       | jq
curl -s localhost:3000/health/ready | jq   # {"status":"ok","checks":{"postgres":"up"}}

# zera a auditoria entre cenários
curl -s -X DELETE localhost:8080/_requests
curl -s -X DELETE localhost:8081/_callbacks
```

Atalho útil para contar tentativas por chave:

```bash
curl -s localhost:8080/_requests \
  | jq -r '.requests[] | "\(.rota | split("/") | last) \(.chave)"' \
  | sort | uniq -c
```

> ⚠️ **Repetir um cenário exige `requestId` novo.** Os `requestId` fixos abaixo
> (`demo-ca01`, `demo-ca04`, …) são chave de idempotência de 24h: rodar o mesmo
> comando duas vezes devolve `202` na segunda, mas o painel mostra o evento com
> *Functions triggered: —* e nenhuma run nova. Isso é a deduplicação (RF-04), não
> falha de trigger. Para repetir, acrescente um sufixo:
>
> ```bash
> "requestId": "demo-ca04-$(date +%s)"
> ```
>
> O CA-08 é justamente o cenário que **explora** esse comportamento de propósito.

No painel em `localhost:8288`, aba **Apps**: `poc-workflow-integracao` deve
aparecer sincronizado, com **2 funções**. Se aparecer zero, o `-u` do compose não
alcançou o app — ver o cuidado no [tasks.md](tasks.md#etapa-9--docker).

---

## CA-13 — sobe com um comando

**Passa se** os cinco serviços ficam saudáveis, `/health/ready` responde 200 e o
painel lista o app com as duas funções, sem nenhum passo manual além do
`docker compose up`.

---

## CA-01 — integração completa de artigos/SKUs

```bash
curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d @- <<'JSON' | jq
{
  "requestId": "demo-ca01",
  "callbackUrl": "http://callback-mock:8081/callback-inexistente",
  "payload": [
    {
      "Artigo_Sku": "SKU-001",
      "Descricao": "Camiseta Básica Algodão",
      "Ncm": "61091000",
      "OrigemMercadoria": 0,
      "Marca": "WizosWear",
      "Tags": [{ "Descricao": "Cor", "Valor": "Preto" }],
      "Skus": [
        { "Sku": "SKU-001-PRETO-M", "Cor": "Preto", "Tamanho": "M",
          "Imagens": [{ "Ordem": 1, "url": "https://cdn.exemplo.com/1.jpg" }] },
        { "Sku": "SKU-001-PRETO-G", "Cor": "Preto", "Tamanho": "G",
          "Imagens": [] }
      ]
    },
    { "Artigo_Sku": "SKU-002", "Descricao": "Produto Mínimo", "Ncm": "39269090",
      "OrigemMercadoria": 0, "Tags": [], "Skus": [{ "Sku": "SKU-002-UNICO", "Imagens": [] }] }
  ]
}
JSON
```

**Esperado** — `202` com `{ "data": { "requestId": "demo-ca01", "eventId": "...", "artigos": 2, "skus": 3 } }`.

```bash
curl -s localhost:8080/_requests | jq '.requests[] | "\(.rota) \(.chave)"'
```

**Passa se** o core recebeu, nesta ordem: `/Artigo SKU-001`,
`/SKU SKU-001-PRETO-M`, `/SKU SKU-001-PRETO-G`, `/Artigo SKU-002`,
`/SKU SKU-002-UNICO`. E no painel, a run mostra 6 passos (`validar-payload` + 5),
todos verdes, com entrada e saída inspecionáveis. Nenhum callback disparado.

**A observar** — cada artigo e cada SKU é um passo com identificador legível
(`sku:SKU-001:SKU-001-PRETO-M`), não uma caixa preta chamada "processar lote".
É a resposta à pergunta de **observabilidade** do [objetivo](spec.md#1-objetivo).

---

## CA-04 — retry de SKU, com o artigo já integrado

Um SKU com `FAIL-` no nome faz o core devolver 500.

```bash
curl -s -X DELETE localhost:8080/_requests

curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d @- <<'JSON' | jq
{
  "requestId": "demo-ca04",
  "callbackUrl": "http://callback-mock:8081/callback",
  "payload": [
    { "Artigo_Sku": "SKU-010", "Descricao": "Camiseta", "Ncm": "61091000",
      "OrigemMercadoria": 0, "Tags": [], "Skus": [
        { "Sku": "SKU-010-OK",   "Imagens": [] },
        { "Sku": "FAIL-010-M",   "Imagens": [] },
        { "Sku": "SKU-010-OK-2", "Imagens": [] }
      ] }
  ]
}
JSON
```

O retry usa backoff, então o cenário leva ~2 minutos até o callback sair.

```bash
curl -s localhost:8080/_requests \
  | jq -r '.requests[] | "\(.rota | split("/") | last) \(.chave)"' | sort | uniq -c
curl -s 'localhost:8081/_callbacks?requestId=demo-ca04' \
  | jq '{ contratoOk, relatorio: .callbacks[0].relatorio }'
```

**Passa se** a contagem por chave é exatamente:

```
  1 Artigo SKU-010
  1 SKU SKU-010-OK
  4 SKU FAIL-010-M      ← 3 retentativas
  1 SKU SKU-010-OK-2    ← o laço seguiu depois da falha
```

e `contratoOk` é `true`, com o relatório:

```json
{
  "requestId": "demo-ca04",
  "runId": "01KZEP05339D3E7YS6D1CCDETW",
  "tipo": "ARTIGO_SKU",
  "status": "PARCIAL",
  "recebidos": 4,
  "integrados": 3,
  "falhas": [
    { "tipo": "SKU", "chave": "FAIL-010-M", "artigoSku": "SKU-010",
      "code": "CORE_INDISPONIVEL",
      "mensagem": "500 Internal Server Error — {\"message\":\"falha simulada\"}" }
  ],
  "ocorridoEm": "2026-08-07T18:00:55.665Z"
}
```

No painel, a run mostra `sku:SKU-010:FAIL-010-M` vermelho com 4 tentativas, os
demais passos verdes com 1, e `callback-falhas` executado uma vez.

**A observar — retry inteligente.** O contador é **por passo**: o SKU ruim gastou
4 tentativas, o artigo e os SKUs irmãos gastaram 1 cada.

**A observar — durabilidade.** Ao longo dessas 4 tentativas o Inngest reinvocou a
função quatro vezes, e mesmo assim `Artigo SKU-010` aparece **1x** e
`SKU-010-OK` **1x**. Isso é a memoização em ação: cada reinvocação recuperou os
passos concluídos do estado gravado em vez de bater no core outra vez. Sem isso,
reprocessar um lote de 500 artigos por causa de um SKU custaria 500 chamadas
repetidas.

Para ver de forma explícita, abra a run no painel e clique em **Rerun**: a
contagem em `/_requests` não muda para os passos que já tinham dado certo.

---

## CA-05 — SKU não é enviado quando o artigo falha

```bash
curl -s -X DELETE localhost:8080/_requests

curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d @- <<'JSON' | jq
{
  "requestId": "demo-ca05",
  "callbackUrl": "http://callback-mock:8081/callback",
  "payload": [
    { "Artigo_Sku": "FAIL-020", "Descricao": "Vai falhar", "Ncm": "61091000",
      "OrigemMercadoria": 0, "Tags": [], "Skus": [{ "Sku": "SKU-020-M", "Imagens": [] }] },
    { "Artigo_Sku": "SKU-021", "Descricao": "Vai passar", "Ncm": "61091000",
      "OrigemMercadoria": 0, "Tags": [], "Skus": [{ "Sku": "SKU-021-M", "Imagens": [] }] }
  ]
}
JSON

curl -s localhost:8080/_requests | jq '.requests[] | "\(.rota) \(.chave)"'
```

**Passa se** o core recebeu `/Artigo FAIL-020` (4 vezes), `/Artigo SKU-021` e
`/SKU SKU-021-M` — e **nunca** `/SKU SKU-020-M`. No callback, duas falhas:

```json
[
  { "tipo": "ARTIGO", "chave": "FAIL-020", "code": "CORE_INDISPONIVEL" },
  { "tipo": "SKU", "chave": "SKU-020-M", "artigoSku": "FAIL-020",
    "code": "ARTIGO_PAI_FALHOU" }
]
```

**A observar** — `ARTIGO_PAI_FALHOU` e não `CORE_REJEITOU_INTEGRACAO`: o SKU não
foi recusado, ele não chegou a ser enviado. A causa raiz está na mesma lista.

---

## CA-06 — 4xx não gasta retentativa

`REJECT-` no nome faz o core devolver 422.

```bash
curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d '{"requestId":"demo-ca06","callbackUrl":"http://callback-mock:8081/callback",
       "payload":[{"Artigo_Sku":"SKU-030","Descricao":"x","Ncm":"61091000",
       "OrigemMercadoria":0,"Tags":[],"Skus":[{"Sku":"REJECT-030","Imagens":[]}]}]}' | jq
```

**Passa se** `sku:SKU-030:REJECT-030` falha com **1 tentativa só** e código
`CORE_REJEITOU_INTEGRACAO`. O core registra **1** POST, não 4.

## CA-07 — 429 respeita o Retry-After

```bash
curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d '{"requestId":"demo-ca07","callbackUrl":"http://callback-mock:8081/callback",
       "payload":[{"Artigo_Sku":"SKU-040","Descricao":"x","Ncm":"61091000",
       "OrigemMercadoria":0,"Tags":[],"Skus":[{"Sku":"THROTTLE-040","Imagens":[]}]}]}' | jq
```

**Passa se** o intervalo entre as tentativas do passo é de ~5s (o `Retry-After`
que o mock devolve), e não o backoff padrão do motor.

---

## CA-08 — idempotência por requestId

```bash
curl -s -X DELETE localhost:8080/_requests

for i in 1 2; do
  curl -s -X POST localhost:3000/integracoes/produtos \
    -H 'content-type: application/json' \
    -d '{"requestId":"demo-ca08","callbackUrl":"http://callback-mock:8081/callback",
         "payload":[{"Artigo_Sku":"SKU-050","Descricao":"x","Ncm":"61091000",
         "OrigemMercadoria":0,"Tags":[],"Skus":[{"Sku":"SKU-050-M","Imagens":[]}]}]}' | jq -c
done

curl -s localhost:8080/_requests | jq '.total'
```

**Passa se** os dois POSTs devolvem `202` (o evento foi aceito nas duas vezes), o
painel mostra **uma** run — o segundo evento aparece com *Functions triggered: —* —
e o core recebeu **2** requisições no total (1 artigo + 1 SKU), não 4.

**A observar** — o `202` do segundo POST não é mentira: o evento *foi* aceito. A
deduplicação acontece depois, na entrada do workflow, então a resposta HTTP não
consegue distinguir os dois casos. Quem precisa saber se houve execução olha o
painel. E a garantia só existe porque o cliente **mandou** a chave: sem
`requestId`, o sistema gera um UUID e os dois envios viram duas integrações.

---

## CA-11 — callback inacessível derruba a run

```bash
curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d '{"requestId":"demo-ca11","callbackUrl":"http://callback-mock:8081/callback-fail",
       "payload":[{"Artigo_Sku":"SKU-070","Descricao":"x","Ncm":"61091000",
       "OrigemMercadoria":0,"Tags":[],"Skus":[{"Sku":"REJECT-070","Imagens":[]}]}]}' | jq

# ~2 min depois
docker compose logs callback-mock | grep -c '"msg":"falha simulada"'   # → 4
docker compose logs app | grep demo-ca11 | grep 'falhou após'
```

**Passa se** o `callback-fail` recebeu **4** tentativas, a run termina **vermelha**
no painel, e o log do app traz:

```json
{
  "level": "ERROR",
  "time": "2026-08-13 10:42:15.336",
  "runId": "01KZEPEJGMSCESP91JP82T5W18",
  "requestId": "demo-ca11",
  "err": "CORE_INDISPONIVEL: 500 Internal Server Error — {\"message\":\"callback indisponível\"}",
  "msg": "Workflow de produtos falhou após as retentativas"
}
```

O erro não é engolido: o cliente não recebeu a notificação, e isso fica visível no
painel **e** no log da aplicação (RF-24) — que é onde o alerta olha.

**A observar** — o código é `CALLBACK_INDISPONIVEL`, não `CORE_INDISPONIVEL`. O
core está saudável; foi o callback do cliente que caiu. Reportar como `CORE_*`
mandaria o plantão investigar o sistema errado.

### Variante: callback devolve 4xx

Troque para `"callbackUrl": "http://callback-mock:8081/callback-reject"`.

**Passa se** o passo `callback-falhas` falha em **1 tentativa só**, com
`CALLBACK_REJEITADO`. URL ou formato errado não melhora com nova tentativa — a
mesma política do 4xx do core, com o código que identifica o destino certo.

---

## CA-12 — tabela de preços

```bash
curl -s -X DELETE localhost:8080/_requests

curl -s -X POST localhost:3000/integracoes/precos \
  -H 'content-type: application/json' \
  -d @- <<'JSON' | jq
{
  "requestId": "demo-ca12",
  "callbackUrl": "http://callback-mock:8081/callback",
  "payload": [
    { "PoliticaPreco_Codigo": 1, "PoliticaPreco_Nome": "Tabela Varejo",
      "Artigo_Sku": "SKU-001", "Sku": null, "Vigencia": "2026-08-01T00:00:00",
      "PrecoVista": 79.90, "PrecoPrazo": 89.90, "PrecoAnterior": 99.90,
      "Condicao": "Novo" }
  ]
}
JSON

curl -s localhost:8080/_requests | jq '.requests'
```

**Passa se** `202` com `{"precos":1}`, o passo se chama `preco:1:SKU-001:_`, e o
core recebeu 1 POST em `/Preco` com `"Sku": null` — não `""`. A distinção importa:
`null` é preço no nível do artigo.

---

## CA-02 / CA-03 — validação nas duas camadas

```bash
# Forma errada: 400 na hora, nenhum evento publicado
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d '{"callbackUrl":"https://x.com/h","payload":[{"Descricao":"sem Artigo_Sku"}]}'
# → 400

# Forma certa, regra de negócio errada (Ncm com 3 dígitos): 202 e falha no workflow
curl -s -X POST localhost:3000/integracoes/produtos \
  -H 'content-type: application/json' \
  -d '{"requestId":"demo-ca03","callbackUrl":"http://callback-mock:8081/callback",
       "payload":[{"Artigo_Sku":"SKU-060","Descricao":"x","Ncm":"123",
       "OrigemMercadoria":0,"Tags":[],"Skus":[{"Sku":"SKU-060-M","Imagens":[]}]}]}' | jq
```

**Passa se** o primeiro devolve `400` e o segundo `202` — e a run do segundo falha
no passo `validar-payload` com `PAYLOAD_INVALIDO`, **1 tentativa só**, sem nenhuma
chamada ao core (confira em `/_requests`), e com callback contendo
`{"code":"ARTIGO_INVALIDO","mensagem":"Ncm deve ter 8 dígitos numéricos"}`.

---

## Apontando para o core real

```bash
CORE_BASE_URL=https://core.exemplo.com CORE_API_KEY=chave-real \
  docker compose up -d app
```

Nenhuma alteração de código (RF-27). Antes disso, confirmar as premissas P-01 a
P-03 do [spec.md](spec.md#8-premissas) — o formato de corpo das três rotas é
presumido, e o core falso implementa a presunção.

## Encerrar

```bash
docker compose down       # mantém o volume do Postgres
docker compose down -v    # apaga tudo
```
