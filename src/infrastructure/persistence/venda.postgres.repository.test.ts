import { describe, expect, it } from 'vitest'
import { createNotaFiscal } from '../../domain/entities/nota-fiscal.js'
import { createVenda } from '../../domain/entities/venda.js'
import {
  comNota,
  NOTA_AUTORIZADA,
  NOTA_REJEITADA,
  VENDA_COMPLETA,
  VENDA_MINIMA,
} from '../../test/payloads.js'
import type { Banco, Consulta } from './postgres.pool.js'
import { VendaPostgresRepository } from './venda.postgres.repository.js'

interface Executada {
  sql: string
  valores: unknown[]
}

/** `Banco` falso que só grava o que foi executado, e se veio em transação. */
function bancoFalso() {
  const executadas: Executada[] = []
  let transacoes = 0

  const consulta: Consulta = {
    async query<R>(sql: string, valores: readonly unknown[] = []) {
      executadas.push({ sql: sql.replace(/\s+/g, ' ').trim(), valores: [...valores] })
      return [] as R[]
    },
  }

  const banco: Banco = {
    query: consulta.query,
    async transacao(fn) {
      transacoes++
      return fn(consulta)
    },
  }

  return { banco, executadas, contarTransacoes: () => transacoes }
}

const sqlsDe = (executadas: Executada[]) => executadas.map(e => e.sql)

describe('VendaPostgresRepository — salvar', () => {
  it('grava cabeçalho, itens e pagamentos numa transação só', async () => {
    // Uma venda com metade dos itens é pior do que uma venda ausente: o total
    // do cabeçalho passaria a mentir.
    const { banco, executadas, contarTransacoes } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_COMPLETA))

    expect(contarTransacoes()).toBe(1)
    expect(sqlsDe(executadas)[0]).toContain('INSERT INTO venda ')
    expect(sqlsDe(executadas).filter(s => s.includes('INSERT INTO venda_item'))).toHaveLength(2)
    expect(
      sqlsDe(executadas).filter(s => s.includes('INSERT INTO venda_pagamento'))
    ).toHaveLength(2)
  })

  it('é idempotente por venda_id — o passo pode reexecutar', async () => {
    // Um INSERT puro devolveria violação de chave primária, que o motor leria
    // como falha e retentaria mais três vezes.
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_COMPLETA))

    expect(executadas[0].sql).toContain('ON CONFLICT (venda_id) DO UPDATE')
  })

  it('regrava itens e pagamentos em vez de reconciliar linha a linha', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_COMPLETA))

    const sqls = sqlsDe(executadas)
    expect(sqls).toContain('DELETE FROM venda_item WHERE venda_id = $1')
    expect(sqls).toContain('DELETE FROM venda_pagamento WHERE venda_id = $1')
    // O DELETE precisa vir antes do primeiro INSERT do mesmo grupo.
    expect(sqls.indexOf('DELETE FROM venda_item WHERE venda_id = $1')).toBeLessThan(
      sqls.findIndex(s => s.includes('INSERT INTO venda_item'))
    )
  })

  it('grava os totais derivados e os opcionais do cabeçalho', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_COMPLETA))

    expect(executadas[0].valores).toEqual([
      'VENDA-2026-0001',
      'LOJA-SP-01',
      'PDV-03',
      '2026-08-12T14:32:10',
      179.7,
      9.9,
      169.8,
      '34475634008',
      'Consumidor',
      null,
    ])
  })

  it('opcional ausente vira NULL na coluna, não `undefined`', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_MINIMA))

    expect(executadas[0].valores.slice(-3)).toEqual([null, null, null])
    const item = executadas.find(e => e.sql.includes('INSERT INTO venda_item'))
    expect(item?.valores.slice(-4)).toEqual([null, null, null, null])
  })

  it('o pagamento é numerado por sequência — a chave composta precisa disso', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).salvar(createVenda(VENDA_COMPLETA))

    const pagamentos = executadas.filter(e =>
      e.sql.includes('INSERT INTO venda_pagamento')
    )
    expect(pagamentos.map(p => p.valores[1])).toEqual([0, 1])
  })
})

describe('VendaPostgresRepository — registrarNotaFiscal', () => {
  it('grava o veredito com upsert por venda_id', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).registrarNotaFiscal(
      createNotaFiscal(NOTA_AUTORIZADA)
    )

    expect(executadas[0].sql).toContain('INSERT INTO nota_fiscal')
    expect(executadas[0].sql).toContain('ON CONFLICT (venda_id) DO UPDATE')
    expect(executadas[0].valores.slice(0, 5)).toEqual([
      'VENDA-2026-0001',
      'AUTORIZADA',
      '35260607870440001110650300000000021000001943',
      '135260000123456',
      null,
    ])
  })

  it('rejeição grava motivo e nenhuma chave — não há documento', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).registrarNotaFiscal(
      createNotaFiscal(NOTA_REJEITADA)
    )

    expect(executadas[0].valores.slice(0, 5)).toEqual([
      'VENDA-2026-0001',
      'REJEITADA',
      null,
      null,
      'Duplicidade de NF-e com diferença na chave de acesso',
    ])
  })

  it('persiste o XML sem interpretar', async () => {
    const { banco, executadas } = bancoFalso()

    await new VendaPostgresRepository(banco).registrarNotaFiscal(
      createNotaFiscal(comNota({ Xml: '<nfeProc>x</nfeProc>' }))
    )

    expect(executadas[0].valores.at(-1)).toBe('<nfeProc>x</nfeProc>')
  })

  it('não abre transação: é uma instrução só', async () => {
    const { banco, contarTransacoes } = bancoFalso()

    await new VendaPostgresRepository(banco).registrarNotaFiscal(
      createNotaFiscal(NOTA_AUTORIZADA)
    )

    expect(contarTransacoes()).toBe(0)
  })
})
