# Contrato — Persistência

Fonte da verdade em código: `src/infrastructure/persistence/schema.ts`.

SQL puro sobre o `pg`, sem ORM
([ADR-013](../plan.md#adr-013--sql-puro-no-pg-schema-aplicado-no-boot)). O schema
é aplicado no **boot**, por `app.preparar()`, com `CREATE TABLE IF NOT EXISTS`.

> **Por que no boot e não em `docker/postgres/init/`.** Aquele diretório roda uma
> única vez, na criação do volume. Quem já subiu o compose antes desta spec tem o
> volume criado e nunca veria as tabelas novas — o sintoma seria
> `relation "venda" does not exist` num ambiente que subiu sem erro nenhum.

---

## Tabelas

```
venda ──┬── venda_item        (venda_id, numero_item)
        ├── venda_pagamento   (venda_id, sequencia)
        └── nota_fiscal       (venda_id)

estoque              (sku)
estoque_movimento    (venda_id, numero_item)
```

### `venda`

| Coluna | Tipo | Nota |
|---|---|---|
| `venda_id` | `TEXT` **PK** | chave de negócio do PDV |
| `loja_id`, `pdv_id` | `TEXT NOT NULL` | |
| `emitida_em` | `TEXT NOT NULL` | ISO como veio; não normalizamos fuso do cliente |
| `valor_bruto`, `valor_desconto`, `valor_total` | `NUMERIC(14,2) NOT NULL` | derivados dos itens |
| `cliente_documento`, `cliente_nome`, `observacao` | `TEXT` | `NULL` quando ausente |
| `registrada_em` | `TIMESTAMPTZ` default `now()` | quando **nós** gravamos |

`emitida_em` é `TEXT` de propósito: o campo é o instante do PDV, e convertê-lo
para `TIMESTAMPTZ` exigiria decidir um fuso quando o payload vem sem — que é
inventar informação. A mesma decisão da spec 001 para `Inclusao`/`Vigencia`.

### `venda_item`

PK composta `(venda_id, numero_item)`. `quantidade` é `NUMERIC(14,4)` — venda a
peso existe.

### `venda_pagamento`

PK composta `(venda_id, sequencia)`. `sequencia` é a posição no array: duas
parcelas no mesmo cartão são duas linhas legítimas, e sem a sequência elas
colidiriam.

### `nota_fiscal`

PK `venda_id` — uma nota por venda. `chave_acesso` tem índice **único parcial**:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS nota_fiscal_chave_acesso_idx
  ON nota_fiscal (chave_acesso) WHERE chave_acesso IS NOT NULL
```

Parcial porque nota rejeitada não tem chave, e várias linhas com `NULL` são
legítimas. Único porque chave de acesso é única em âmbito nacional — e se duas
vendas nossas gravarem a mesma, é bug, e é melhor descobrir no `INSERT`.

`xml` guarda o documento **sem interpretação**.

### `estoque`

| Coluna | Tipo |
|---|---|
| `sku` | `TEXT` **PK** |
| `quantidade` | `NUMERIC(14,4) NOT NULL` |
| `atualizado_em` | `TIMESTAMPTZ` |

Sem depósito e sem lote (premissa **P-17**).

### `estoque_movimento`

| Coluna | Tipo |
|---|---|
| `venda_id`, `numero_item` | **PK composta** |
| `sku`, `quantidade`, `saldo_apos` | |
| `aplicado_em` | `TIMESTAMPTZ` |

**A chave primária é a razão de a tabela existir.** Ver
[ADR-014](../plan.md#adr-014--a-idempotência-da-baixa-é-do-adaptador-não-do-motor).

---

## Idempotência

### `salvar(venda)` — uma transação

```sql
INSERT INTO venda (…) VALUES (…)
  ON CONFLICT (venda_id) DO UPDATE SET …;
DELETE FROM venda_item      WHERE venda_id = $1;   -- regrava inteiro
INSERT INTO venda_item (…)  VALUES (…);            -- 1 por item
DELETE FROM venda_pagamento WHERE venda_id = $1;
INSERT INTO venda_pagamento (…) VALUES (…);
```

`ON CONFLICT DO UPDATE` porque o passo pode reexecutar: um `INSERT` puro
devolveria violação de chave primária, que o motor leria como falha e retentaria
mais três vezes.

Itens e pagamentos são **regravados** em vez de reconciliados linha a linha. Uma
venda é imutável depois de emitida; se o payload mudou entre as tentativas, a
versão boa é a última.

Tudo numa transação: uma venda com metade dos itens é pior do que uma venda
ausente, porque o total do cabeçalho passaria a mentir.

### `registrarNotaFiscal(nota)` — uma instrução

`INSERT … ON CONFLICT (venda_id) DO UPDATE`. Sem transação: é uma instrução só.

### `baixar(sku, quantidade, vendaId, numeroItem)` — uma transação

```sql
-- 1. o movimento já existe? então nada a fazer.
SELECT quantidade, saldo_apos FROM estoque_movimento
  WHERE venda_id = $1 AND numero_item = $2;

-- 2. trava a linha do saldo
SELECT quantidade FROM estoque WHERE sku = $1 FOR UPDATE;
--    sem linha            → SkuSemEstoqueError
--    saldo < quantidade   → EstoqueInsuficienteError

-- 3. subtrai
UPDATE estoque SET quantidade = quantidade - $2, atualizado_em = now()
  WHERE sku = $1 RETURNING quantidade;

-- 4. registra a identidade do movimento
INSERT INTO estoque_movimento (venda_id, numero_item, sku, quantidade, saldo_apos)
  VALUES ($1,$2,$3,$4,$5);
```

Os passos 1 e 2 resolvem problemas diferentes:

| Passo | Contra o quê |
|---|---|
| 1 — checagem do movimento | **retentativa**: o `UPDATE` efetivou e a conexão caiu antes da resposta |
| 2 — `FOR UPDATE` | **concorrência**: duas vendas do mesmo SKU leem o saldo e ambas se acham autorizadas a vender a última peça |

Erro de domínio dentro da transação faz `ROLLBACK` e sobe intacto — é o que
garante que uma baixa recusada não deixe o movimento gravado.

---

## Tradução de erro

| SQLSTATE | Erro de domínio | Retenta? |
|---|---|---|
| classe **23** (`23505` chave duplicada, `23503` FK, `23502` `NOT NULL`, `23514` `CHECK`, `23P01`) | `BANCO_CONFLITO` | **não** |
| qualquer outro, ou sem SQLSTATE | `BANCO_INDISPONIVEL` | sim |

A classe 23 é a única que vale distinguir, e por um motivo específico: ela é
**determinística**. Retentar manda o mesmo dado e recebe a mesma recusa, então
quatro tentativas são quatro desperdícios — e o relatório ainda diria "banco fora
do ar" para um banco perfeitamente saudável, mandando o plantão investigar a
coisa errada. Foi exatamente o que a demo pegou.

**Trade-off assumido**: um SQL com erro de sintaxe (`42601`) continua gastando as
quatro tentativas. Classificar cada classe do SQLSTATE traz mais risco de errar
do que ganho, e o custo de marcar um failover de banco como não-retentável é
perder a venda que o retry teria salvo. A mensagem original do Postgres é
preservada nos dois casos — é o que diagnostica, e ela só carrega nome de
constraint, não dado de terceiro.

`NUMERIC` chega como **string** no driver, de propósito: converter para `double`
lá dentro perderia precisão em silêncio. Quem lê converte.

---

## Estoque inicial

`ESTOQUE_SEED=SKU-A:50,SKU-B:10` aplica, no boot:

```sql
INSERT INTO estoque (sku, quantidade) VALUES ($1, $2)
  ON CONFLICT (sku) DO NOTHING
```

`DO NOTHING` e não `DO UPDATE`: um restart do container não pode repor saldo que
as vendas já consumiram — seria um estoque que se regenera sozinho, e a demo de
`ESTOQUE_INSUFICIENTE` nunca falharia.

Vazio por default. Entrada malformada **derruba o boot** em vez de ser ignorada:
um seed que "não pegou" viraria `SKU_SEM_ESTOQUE` na primeira venda, com o
sintoma a três camadas de distância da causa.

---

## Consultas úteis na demo

```sql
-- a venda, com o documento fiscal
SELECT v.venda_id, v.valor_total, n.status, n.chave_acesso, n.protocolo
  FROM venda v LEFT JOIN nota_fiscal n USING (venda_id)
 ORDER BY v.registrada_em DESC LIMIT 5;

-- saldo e o que saiu
SELECT e.sku, e.quantidade AS saldo,
       (SELECT COALESCE(SUM(m.quantidade), 0)
          FROM estoque_movimento m WHERE m.sku = e.sku) AS baixado
  FROM estoque e ORDER BY e.sku;

-- movimentos de uma venda: a prova da baixa única por item
SELECT numero_item, sku, quantidade, saldo_apos, aplicado_em
  FROM estoque_movimento WHERE venda_id = 'VENDA-2026-0001'
 ORDER BY numero_item;
```
