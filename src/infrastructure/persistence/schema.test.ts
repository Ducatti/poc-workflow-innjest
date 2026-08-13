import { describe, expect, it } from 'vitest'
import { createLoggerSpy } from '../../test/fakes.js'
import type { Banco, Consulta } from './postgres.pool.js'
import { aplicarSchema, DDL, semearEstoque } from './schema.js'

function bancoFalso() {
  const sqls: string[] = []
  const valores: unknown[][] = []

  const consulta: Consulta = {
    async query<R>(sql: string, params: readonly unknown[] = []) {
      sqls.push(sql)
      valores.push([...params])
      return [] as R[]
    },
  }

  const banco: Banco = { query: consulta.query, transacao: fn => fn(consulta) }

  return { banco, sqls, valores }
}

describe('aplicarSchema', () => {
  it('executa todas as instruções do DDL', async () => {
    const { banco, sqls } = bancoFalso()

    await aplicarSchema(banco, createLoggerSpy())

    expect(sqls).toHaveLength(DDL.length)
  })

  it('cria as tabelas que o workflow de venda usa', async () => {
    const { banco, sqls } = bancoFalso()

    await aplicarSchema(banco, createLoggerSpy())

    const junto = sqls.join('\n')
    for (const tabela of [
      'venda',
      'venda_item',
      'venda_pagamento',
      'nota_fiscal',
      'estoque',
      'estoque_movimento',
    ]) {
      expect(junto).toContain(`CREATE TABLE IF NOT EXISTS ${tabela} (`)
    }
  })

  it('toda instrução é idempotente — o boot roda a cada restart', async () => {
    // Sem `IF NOT EXISTS`, o segundo boot derrubaria o processo. E como o DDL
    // é aplicado no boot justamente para funcionar em volume já existente,
    // isto não é detalhe.
    for (const instrucao of DDL) {
      expect(instrucao).toMatch(/IF NOT EXISTS/)
    }
  })

  it('a identidade do movimento de estoque é (venda_id, numero_item)', async () => {
    // É a chave que impede baixa dupla. Se ela mudar, a idempotência do
    // repositório vira decorativa.
    const movimento = DDL.find(d => d.includes('estoque_movimento ('))

    expect(movimento).toContain('PRIMARY KEY (venda_id, numero_item)')
  })

  it('a chave de acesso é única, mas só quando existe', async () => {
    // Nota rejeitada não tem chave, e várias linhas com NULL são legítimas —
    // daí o índice parcial em vez de UNIQUE na coluna.
    const indice = DDL.find(d => d.includes('nota_fiscal_chave_acesso_idx'))

    expect(indice).toContain('WHERE chave_acesso IS NOT NULL')
  })
})

describe('semearEstoque', () => {
  it('insere cada semente sem repor o que já existe', async () => {
    // `DO NOTHING` e não `DO UPDATE`: um restart não pode regenerar saldo que
    // as vendas consumiram, senão a demo de ESTOQUE_INSUFICIENTE nunca falha.
    const { banco, sqls, valores } = bancoFalso()

    await semearEstoque(
      banco,
      [
        { sku: 'SKU-A', quantidade: 50 },
        { sku: 'SKU-B', quantidade: 10 },
      ],
      createLoggerSpy()
    )

    expect(sqls).toHaveLength(2)
    expect(sqls[0]).toContain('ON CONFLICT (sku) DO NOTHING')
    expect(valores).toEqual([
      ['SKU-A', 50],
      ['SKU-B', 10],
    ])
  })

  it('lista vazia não toca no banco — o default em produção', async () => {
    const { banco, sqls } = bancoFalso()

    await semearEstoque(banco, [], createLoggerSpy())

    expect(sqls).toEqual([])
  })
})
