# Demo 002 — Roteiro de aceite manual

Os critérios que só se verificam com o stack de pé. Os automatizados estão na
suíte (`npm run check`); a tabela completa em [spec.md](spec.md#6-critérios-de-aceite).

```bash
docker compose up -d --build
```

| Serviço | URL |
|---|---|
| API + OpenAPI | http://localhost:3000/docs |
| Painel do Inngest | http://localhost:8288 |
| Notas emitidas (autorizador falso) | http://localhost:8082/_notas |
| Callbacks recebidos | http://localhost:8081/_callbacks |

O terceiro lado da integração agora tem serviço próprio:

| | Papel | Comportamento |
|---|---|---|
| `fiscal-mock` | **autorizador fiscal** | aceita a emissão com `202` e devolve o veredito `FISCAL_MOCK_DELAY_MS` depois, por `POST` na `RetornoUrl` |

> No compose, `VENDA_PRAZO_NOTA=2m` e `FISCAL_MOCK_DELAY_MS=3000`. As duas são
> **interpoladas**, então dá para ajustá-las pelo ambiente sem editar o YAML:
>
> ```bash
> FISCAL_MOCK_DELAY_MS=60000 docker compose up -d fiscal-mock
> VENDA_PRAZO_NOTA=45s       docker compose up -d app
> ```
>
> Confira que pegou — o serviço loga o valor no boot:
> `docker compose logs fiscal-mock | grep -o 'atrasoAutorizacaoMs":[0-9]*'`.

O roteiro usa `jq` para montar payloads. Sem ele, troque por `node -e` ou edite o
JSON à mão — nada aqui depende de `jq` em si.

**Reserve ~15 minutos.** O CA-28 sozinho leva cerca de 5, porque as quatro
tentativas do passo têm backoff exponencial de verdade.

---

## Preparação

```bash
docker compose ps                          # 6 serviços de pé
curl -s localhost:3000/health/ready | jq   # {"status":"ok","checks":{"postgres":"up"}}

# zera as auditorias entre cenários
curl -s -X DELETE localhost:8081/_callbacks
curl -s -X DELETE localhost:8082/_notas
```

Atalhos que valem colar no terminal:

```bash
psql() { docker compose exec -T postgres psql -U poc -d poc -c "$1"; }

saldo()  { psql "SELECT sku, quantidade FROM estoque ORDER BY sku;"; }
vendas() { psql "SELECT v.venda_id, v.valor_total, n.status, n.chave_acesso
                   FROM venda v LEFT JOIN nota_fiscal n USING (venda_id)
                  ORDER BY v.registrada_em DESC LIMIT 5;"; }
```

```bash
saldo   # SKU-001-PRETO-M 50 | SKU-001-PRETO-G 50 | SKU-002-UNICO 10
```

Se vier vazio, o `ESTOQUE_SEED` não pegou — confira o log do `app` no boot
(`Estoque inicial semeado`).

No painel em `localhost:8288`, aba **Apps**: `poc-workflow-integracao`
sincronizado, com **3 funções**. Se aparecerem 2, o container do app subiu antes
desta versão.

### O cupom, num arquivo

```bash
cat > /tmp/venda.json <<'JSON'
{
  "callbackUrl": "http://callback-mock:8081/callback",
  "payload": {
    "Venda_Id": "VENDA-DEMO-001",
    "Loja_Id": "LOJA-SP-01",
    "Pdv_Id": "PDV-03",
    "EmitidaEm": "2026-08-12T14:32:10",
    "Cliente": { "Documento": "34475634008", "Nome": "Consumidor" },
    "Itens": [
      { "NumeroItem": 1, "Sku": "SKU-001-PRETO-M", "Artigo_Sku": "SKU-001",
        "Descricao": "Camiseta Básica Algodão Preto M", "Quantidade": 2,
        "ValorUnitario": 79.90, "ValorDesconto": 9.90, "Ncm": "61091000", "Cfop": "5102" },
      { "NumeroItem": 2, "Sku": "SKU-002-UNICO", "Artigo_Sku": "SKU-002",
        "Descricao": "Produto Mínimo", "Quantidade": 1, "ValorUnitario": 19.90 }
    ],
    "Pagamentos": [
      { "Forma": "CREDITO", "Valor": 100.00, "Parcelas": 2, "Bandeira": "VISA" },
      { "Forma": "DINHEIRO", "Valor": 69.80 }
    ]
  }
}
JSON

# troca o Venda_Id — é a chave de idempotência de 24h
venda() { jq --arg id "$1" '.payload.Venda_Id = $id' /tmp/venda.json \
          | curl -s -X POST localhost:3000/integracoes/vendas \
                 -H 'content-type: application/json' -d @- | jq -c; }
```

> ⚠️ **Repetir um cenário exige `Venda_Id` novo.** Aqui o `requestId` default
> **é** o `Venda_Id` (ADR-016): reenviar o mesmo cupom devolve `202` e não
> dispara run nenhuma. Isso é o comportamento correto — o CA-30 explora
> justamente isso.

---

## CA-24 — Ciclo completo

```bash
venda VENDA-DEMO-001
# {"data":{"requestId":"VENDA-DEMO-001","eventId":"01J…","vendaId":"VENDA-DEMO-001","itens":2}}
```

**Abra a run no painel imediatamente.** Nos primeiros ~3 segundos você vê:

```
validar-venda           ✓
persistir-venda         ✓
solicitar-nota-fiscal   ✓
aguardar-nota-fiscal    ⏸  Waiting for event  venda/nota.retornada
```

É esse `⏸` que a spec existe para provar. Nenhum processo nosso está ocupado; a
run está no servidor, esperando.

Passados os 3 segundos:

```
aguardar-nota-fiscal          ✓
registrar-nota-fiscal         ✓
estoque:1:SKU-001-PRETO-M     ✓
estoque:2:SKU-002-UNICO       ✓
```

E o retorno da função, no topo:

```json
{ "vendaId": "VENDA-DEMO-001", "notaFiscal": "AUTORIZADA chave=352608… protocolo=1352…",
  "recebidos": 4, "integrados": 4, "falhas": 0 }
```

**Confira o efeito, não só a UI:**

```bash
vendas
#  VENDA-DEMO-001 | 169.80 | AUTORIZADA | 35260807870440001110650300000000011000000?? (44 dígitos)

saldo
#  SKU-001-PRETO-M 48.0000   ← era 50
#  SKU-002-UNICO    9.0000   ← era 10

curl -s localhost:8082/_notas | jq '.notas[-1] | {vendaId, status, chaveAcesso, httpRetorno}'
curl -s "localhost:8081/_callbacks" | jq '.total'    # 0 — run sem falha não notifica
```

✅ **CA-24** se: nota `AUTORIZADA` com chave de 44 dígitos, saldo reduzido
exatamente pelas quantidades vendidas, zero callback.

O XML autorizado está gravado:

```bash
psql "SELECT left(xml, 120) FROM nota_fiscal WHERE venda_id = 'VENDA-DEMO-001';"
```

---

## CA-25 — A espera sobrevive a restart

O critério mais importante desta spec.

```bash
# 1. atrasa a "SEFAZ" para 60s, para haver tempo de reiniciar
FISCAL_MOCK_DELAY_MS=60000 docker compose up -d fiscal-mock
docker compose logs fiscal-mock | grep -o 'atrasoAutorizacaoMs":[0-9]*'   # → 60000

# 2. dispara e confirme no painel que está em `aguardar-nota-fiscal ⏸`
venda VENDA-DEMO-002

# 3. derruba e sobe o app NO MEIO DA ESPERA
docker compose restart app
docker compose logs -f app | head -20     # Ctrl+C quando aparecer "Aplicação pronta"

# 4. espere o retorno chegar (até 60s do disparo)
```

```bash
vendas   # VENDA-DEMO-002 | AUTORIZADA
saldo    # caiu mais 2 e mais 1
```

No painel, a run de `VENDA-DEMO-002` completa, e os passos anteriores à espera
aparecem **memoizados** — o `persistir-venda` não rodou de novo.

```bash
psql "SELECT venda_id, count(*) FROM estoque_movimento
       WHERE venda_id = 'VENDA-DEMO-002' GROUP BY venda_id;"
# 2 — um movimento por item, não quatro
```

E o autorizador recebeu **uma** solicitação só, apesar do restart — prova de que
`persistir-venda` e `solicitar-nota-fiscal` voltaram memoizados:

```bash
docker compose logs fiscal-mock |
  grep '"msg":"emissão aceita"' | grep -c '"vendaId":"VENDA-DEMO-002"'   # → 1
```

✅ **CA-25** se: a run retomou depois do restart, uma solicitação ao emissor e
**um** movimento por item.

Devolva o atraso ao normal:

```bash
docker compose up -d fiscal-mock   # sem a env, volta ao default de 3000ms
```

---

## CA-26 — Correlação com várias runs suspensas

```bash
FISCAL_MOCK_DELAY_MS=120000 docker compose up -d fiscal-mock

venda VENDA-DEMO-A
venda VENDA-DEMO-B
venda VENDA-DEMO-C
```

As três ficam em `aguardar-nota-fiscal ⏸` ao mesmo tempo. Em vez de esperar o
mock, **acorde-as na mão e fora de ordem** — o webhook é público:

```bash
retorno() {
  curl -s -X POST localhost:3000/integracoes/vendas/nota-fiscal \
    -H 'content-type: application/json' -d "{
      \"Venda_Id\": \"$1\", \"Status\": \"AUTORIZADA\",
      \"ChaveAcesso\": \"$2\", \"Protocolo\": \"135260000$3\",
      \"Modelo\": 65, \"Serie\": 30, \"Numero\": $3, \"CodigoStatus\": \"100\"
    }" | jq -c
}

retorno VENDA-DEMO-C 35260607870440001110650300000000031000001941 3
retorno VENDA-DEMO-A 35260607870440001110650300000000011000001945 1
retorno VENDA-DEMO-B 35260607870440001110650300000000021000001943 2
```

```bash
psql "SELECT venda_id, numero, chave_acesso FROM nota_fiscal
       WHERE venda_id LIKE 'VENDA-DEMO-%' ORDER BY venda_id;"
```

✅ **CA-26** se cada venda recebeu **a sua** nota: A com `numero` 1, B com 2, C
com 3 — apesar da ordem de chegada ter sido C, A, B.

> As chaves acima são fictícias e podem ter DV inválido; a aplicação só exige 44
> dígitos (INV-N06). O `fiscal-mock` é quem calcula DV de verdade.

Teste o inverso — retorno correlacionado à venda errada:

```bash
venda VENDA-DEMO-D
# no corpo do retorno, mande Venda_Id de OUTRA venda que esteja suspensa
```

A run recusa com `NOTA_FISCAL_INVALIDA` e **nada** é gravado (RF-51).

---

## CA-27 — Contingência: o retorno que nunca chega

O prefixo `SUMIR-` faz o `fiscal-mock` aceitar a emissão e **não** devolver nada.

```bash
docker compose up -d fiscal-mock                  # devolve o atraso ao default
VENDA_PRAZO_NOTA=45s docker compose up -d app     # prazo curto para a demo
docker compose logs app | grep -o 'prazoNotaFiscal":"[^"]*"' | tail -1   # 45s

venda SUMIR-VENDA-DEMO-003
```

No painel: `aguardar-nota-fiscal ⏸`. Passados 45 segundos, a run fica **vermelha**
com `NOTA_FISCAL_NAO_RETORNOU`.

```bash
saldo
# INALTERADO — a mercadoria continua na prateleira

psql "SELECT venda_id FROM venda WHERE venda_id = 'SUMIR-VENDA-DEMO-003';"
# a venda ESTÁ gravada: existe, sem documento fiscal

curl -s "localhost:8081/_callbacks?requestId=SUMIR-VENDA-DEMO-003" \
  | jq '{contratoOk, falhas: .callbacks[0].relatorio.falhas}'
```

O relatório separa causa e efeito:

```json
[
  { "tipo": "NOTA_FISCAL", "code": "NOTA_FISCAL_NAO_RETORNOU", … },
  { "tipo": "ITEM", "numeroItem": 1, "code": "NOTA_FISCAL_NAO_EMITIDA", … },
  { "tipo": "ITEM", "numeroItem": 2, "code": "NOTA_FISCAL_NAO_EMITIDA", … }
]
```

✅ **CA-27** se: run vermelha com o código certo, **zero** baixa de estoque,
`contratoOk: true`, e os itens reportados com código próprio — o cliente não deve
concluir que o banco recusou o movimento.

Devolva o prazo:

```bash
docker compose up -d app   # sem a env, volta ao default do compose (2m)
```

### Bônus — rejeição da SEFAZ (CA-22 no stack real)

```bash
venda DENEGAR-VENDA-DEMO-004
```

```bash
psql "SELECT status, codigo_status, motivo FROM nota_fiscal
       WHERE venda_id = 'DENEGAR-VENDA-DEMO-004';"
# REJEITADA | 539 | Duplicidade de NF-e…

saldo   # inalterado
```

A run fica **verde** (ADR-015): rejeição é resposta, não defeito. O canal do
problema é o callback, que vai para quem corrige o cadastro.

---

## CA-28 — Emissor fora do ar

```bash
venda FAIL-VENDA-DEMO-005
venda REJECT-VENDA-DEMO-006     # 4xx: não retenta
```

**Este é o cenário demorado.** O backoff é exponencial e real: a quarta tentativa
chega perto dos 5 minutos. Conte as tentativas no autorizador em vez de ficar
olhando o painel:

```bash
docker compose logs fiscal-mock | grep -c '"vendaId":"FAIL-VENDA-DEMO-005"'    # → 4
docker compose logs fiscal-mock | grep -c '"vendaId":"REJECT-VENDA-DEMO-006"'  # → 1
```

```bash
psql "SELECT count(*) FROM venda WHERE venda_id = 'FAIL-VENDA-DEMO-005';"
# 1 — persistida uma vez só, memoizada nas retentativas seguintes

docker compose logs app | grep "Workflow de venda falhou"
# EMISSOR_INDISPONIVEL: 500 …   e   EMISSOR_REJEITOU_EMISSAO: 422 …
```

✅ **CA-28** se: 4 tentativas no `FAIL-`, 1 no `REJECT-`, **uma** gravação da
venda, nenhuma nota, nenhuma baixa, e o `onFailure` logando `runId` + `requestId`
+ código.

---

## CA-29 — Item sem saldo não bloqueia os outros

`SKU-002-UNICO` começa com 10. Zere o saldo dele:

```bash
psql "UPDATE estoque SET quantidade = 0 WHERE sku = 'SKU-002-UNICO';"
venda VENDA-DEMO-007
```

```bash
psql "SELECT numero_item, sku, quantidade FROM estoque_movimento
       WHERE venda_id = 'VENDA-DEMO-007';"
# só o item 1 — o item 2 falhou

curl -s "localhost:8081/_callbacks?requestId=VENDA-DEMO-007" \
  | jq '.callbacks[0].relatorio | {status, integrados, recebidos, falhas}'
```

```json
{ "status": "PARCIAL", "integrados": 3, "recebidos": 4,
  "falhas": [ { "tipo": "ITEM", "chave": "SKU-002-UNICO", "numeroItem": 2,
                "code": "ESTOQUE_INSUFICIENTE",
                "mensagem": "Estoque insuficiente para SKU-002-UNICO: solicitado 1, disponível 0" } ] }
```

✅ **CA-29** se: o item 1 baixou, o item 2 entrou no relatório com o número que
faltou, e a run terminou verde com o documento fiscal autorizado.

Distingue-se de SKU sem cadastro — mande um cupom com `Sku: "SKU-INEXISTENTE"` e
o código vira `SKU_SEM_ESTOQUE`. São ações corretivas diferentes: repor versus
cadastrar.

Restaure:

```bash
psql "UPDATE estoque SET quantidade = 10 WHERE sku = 'SKU-002-UNICO';"
```

---

## CA-30 — O mesmo cupom duas vezes

O cenário que motiva o [ADR-016](plan.md#adr-016--venda_id-como-default-do-requestid).

```bash
curl -s -X DELETE localhost:8082/_notas

venda VENDA-DEMO-008
sleep 6
venda VENDA-DEMO-008        # mesmo cupom, como faria um retry de rede do PDV
```

Ambas respondem `202`. No painel, o segundo evento aparece com
*Functions triggered: —* — isso é a deduplicação, não falha de trigger.

```bash
psql "SELECT count(*) FROM nota_fiscal WHERE venda_id = 'VENDA-DEMO-008';"   # 1
psql "SELECT count(*) FROM estoque_movimento WHERE venda_id = 'VENDA-DEMO-008';"  # 2
curl -s localhost:8082/_notas | jq '[.notas[] | select(.vendaId == "VENDA-DEMO-008")] | length'  # 1
```

✅ **CA-30** se: uma run, **um** documento fiscal, dois movimentos (um por item),
e o saldo caiu uma vez só.

Para reprocessar de propósito, é preciso ser explícito:

```bash
jq '.requestId = "reprocesso-1"' /tmp/venda.json | \
  jq '.payload.Venda_Id = "VENDA-DEMO-008"' | \
  curl -s -X POST localhost:3000/integracoes/vendas -H 'content-type: application/json' -d @-
```

---

## Encerramento

```bash
docker compose down          # mantém o volume
docker compose down -v       # zera o Postgres, inclusive o estoque
```

Depois de rodar tudo, marque CA-24 a CA-30 na
[tabela de critérios](spec.md#6-critérios-de-aceite).

> **O roteiro já pegou defeito que a suíte não pegava** — dois de produção e um
> do próprio roteiro. Estão listados em
> [spec.md](spec.md#o-que-a-demo-pegou-e-a-suíte-não). Vale rodar de novo depois
> de mexer no workflow, não só na primeira vez.
