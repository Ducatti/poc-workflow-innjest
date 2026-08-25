import type { Logger } from '../../application/ports/logger.js'
import type { Banco } from './postgres.pool.js'

/**
 * Schema do workflow de venda, aplicado no boot.
 *
 * **Por que no código e não em `docker/postgres/init/`.** Aquele diretório roda
 * uma única vez, na criação do volume. Quem já subiu o compose antes desta spec
 * tem o volume criado e nunca veria as tabelas novas — o sintoma seria
 * `relation "venda" does not exist` na primeira venda, num ambiente que subiu
 * "sem erro". Aplicar no boot funciona em volume novo e em volume existente.
 *
 * **Por que não uma ferramenta de migration.** `CREATE TABLE IF NOT EXISTS` é
 * suficiente enquanto o schema só cresce. No dia em que uma coluna precisar
 * mudar de tipo, isto aqui deixa de bastar — e aí entra Drizzle, Kysely ou
 * `node-pg-migrate`, com um caso concreto na mão. Ver ADR-013.
 *
 * Todas as instruções são idempotentes: subir duas réplicas ao mesmo tempo faz,
 * no pior caso, uma delas perder a corrida do `IF NOT EXISTS` e seguir.
 */
export const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS venda (
     venda_id      TEXT PRIMARY KEY,
     loja_id       TEXT        NOT NULL,
     pdv_id        TEXT        NOT NULL,
     emitida_em    TEXT        NOT NULL,
     valor_bruto   NUMERIC(14,2) NOT NULL,
     valor_desconto NUMERIC(14,2) NOT NULL,
     valor_total   NUMERIC(14,2) NOT NULL,
     cliente_documento TEXT,
     cliente_nome  TEXT,
     observacao    TEXT,
     registrada_em TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  `CREATE TABLE IF NOT EXISTS venda_item (
     venda_id       TEXT    NOT NULL REFERENCES venda(venda_id) ON DELETE CASCADE,
     numero_item    INTEGER NOT NULL,
     sku            TEXT    NOT NULL,
     artigo_sku     TEXT    NOT NULL,
     descricao      TEXT    NOT NULL,
     quantidade     NUMERIC(14,4) NOT NULL,
     valor_unitario NUMERIC(14,2) NOT NULL,
     valor_desconto NUMERIC(14,2) NOT NULL,
     valor_total    NUMERIC(14,2) NOT NULL,
     ncm            TEXT,
     cfop           TEXT,
     unidade_comercial TEXT,
     codigo_ean     TEXT,
     PRIMARY KEY (venda_id, numero_item)
   )`,

  `CREATE TABLE IF NOT EXISTS venda_pagamento (
     venda_id    TEXT    NOT NULL REFERENCES venda(venda_id) ON DELETE CASCADE,
     sequencia   INTEGER NOT NULL,
     forma       TEXT    NOT NULL,
     valor       NUMERIC(14,2) NOT NULL,
     parcelas    INTEGER,
     autorizacao TEXT,
     bandeira    TEXT,
     PRIMARY KEY (venda_id, sequencia)
   )`,

  `CREATE TABLE IF NOT EXISTS nota_fiscal (
     venda_id      TEXT PRIMARY KEY REFERENCES venda(venda_id) ON DELETE CASCADE,
     status        TEXT NOT NULL,
     chave_acesso  TEXT,
     protocolo     TEXT,
     motivo        TEXT,
     modelo        INTEGER,
     serie         INTEGER,
     numero        INTEGER,
     autorizada_em TEXT,
     codigo_status TEXT,
     qr_code       TEXT,
     url_consulta  TEXT,
     xml           TEXT,
     registrada_em TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  // Chave de acesso é única em âmbito nacional; índice parcial porque nota
  // rejeitada não tem chave e várias linhas com NULL são legítimas.
  `CREATE UNIQUE INDEX IF NOT EXISTS nota_fiscal_chave_acesso_idx
     ON nota_fiscal (chave_acesso) WHERE chave_acesso IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS estoque (
     sku           TEXT PRIMARY KEY,
     quantidade    NUMERIC(14,4) NOT NULL,
     atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  // A tabela que torna a baixa idempotente: a chave primária é a identidade do
  // movimento, então a segunda tentativa de baixar o mesmo item da mesma venda
  // colide em vez de subtrair de novo. Ver estoque.postgres.repository.ts.
  `CREATE TABLE IF NOT EXISTS estoque_movimento (
     venda_id    TEXT    NOT NULL,
     numero_item INTEGER NOT NULL,
     sku         TEXT    NOT NULL,
     quantidade  NUMERIC(14,4) NOT NULL,
     saldo_apos  NUMERIC(14,4) NOT NULL,
     aplicado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (venda_id, numero_item)
   )`,

  `CREATE INDEX IF NOT EXISTS estoque_movimento_sku_idx
     ON estoque_movimento (sku)`,
]

export interface SementeEstoque {
  readonly sku: string
  readonly quantidade: number
}

export async function aplicarSchema(
  banco: Banco,
  logger: Logger
): Promise<void> {
  for (const instrucao of DDL) {
    await banco.query(instrucao)
  }

  logger.info('Schema do workflow de venda aplicado', { instrucoes: DDL.length })
}

/**
 * Estoque inicial para a demonstração, vindo de `ESTOQUE_SEED`.
 *
 * `ON CONFLICT DO NOTHING` e não `DO UPDATE`: um restart do container não pode
 * repor saldo que as vendas já consumiram — seria um estoque que se regenera
 * sozinho, e a demo de `ESTOQUE_INSUFICIENTE` nunca falharia.
 *
 * Vazio por default. Em produção a variável não é definida e nada acontece.
 */
export async function semearEstoque(
  banco: Banco,
  sementes: readonly SementeEstoque[],
  logger: Logger
): Promise<void> {
  if (sementes.length === 0) return

  for (const { sku, quantidade } of sementes) {
    await banco.query(
      `INSERT INTO estoque (sku, quantidade) VALUES ($1, $2)
       ON CONFLICT (sku) DO NOTHING`,
      [sku, quantidade]
    )
  }

  logger.info('Estoque inicial semeado', { skus: sementes.length })
}
