import { describe, expect, it } from 'vitest'
import {
  BancoIndisponivelError,
  EstoqueInsuficienteError,
  SkuSemEstoqueError,
} from '../../domain/errors/domain.errors.js'
import { EstoquePostgresRepository } from './estoque.postgres.repository.js'
import type { Banco, Consulta } from './postgres.pool.js'

/**
 * `Banco` falso que responde por prefixo de SQL.
 *
 * Sem Postgres de pé: o que este arquivo verifica é a **lógica** de
 * idempotência e de lock, que é onde mora o risco. Que o SQL executa contra o
 * Postgres de verdade é verificado no roteiro de demo.
 */
interface Respostas {
  movimento?: Record<string, unknown>[]
  saldo?: Record<string, unknown>[]
  update?: Record<string, unknown>[]
  erro?: Error
}

function bancoFalso({ movimento = [], saldo = [], update = [], erro }: Respostas) {
  const sqls: string[] = []
  const valores: unknown[][] = []

  const consulta: Consulta = {
    async query<R>(sql: string, params: readonly unknown[] = []) {
      sqls.push(sql.replace(/\s+/g, ' ').trim())
      valores.push([...params])

      if (erro) throw erro
      if (sql.includes('FROM estoque_movimento')) return movimento as R[]
      if (sql.includes('FOR UPDATE')) return saldo as R[]
      if (sql.startsWith('UPDATE estoque') || sql.includes('UPDATE estoque SET'))
        return update as R[]
      return [] as R[]
    },
  }

  const banco: Banco = {
    query: consulta.query,
    async transacao(fn) {
      return fn(consulta)
    },
  }

  return { banco, sqls, valores }
}

const ENTRADA = {
  sku: 'SKU-001-PRETO-M',
  quantidade: 2,
  vendaId: 'VENDA-2026-0001',
  numeroItem: 1,
}

describe('EstoquePostgresRepository — baixa nova', () => {
  it('confere o movimento, trava o saldo, subtrai e registra', async () => {
    const { banco, sqls } = bancoFalso({
      saldo: [{ quantidade: '10.0000' }],
      update: [{ quantidade: '8.0000' }],
    })

    const baixa = await new EstoquePostgresRepository(banco).baixar(ENTRADA)

    expect(baixa).toEqual({
      sku: 'SKU-001-PRETO-M',
      numeroItem: 1,
      quantidade: 2,
      saldoAnterior: 10,
      saldoAtual: 8,
      jaAplicada: false,
    })
    expect(sqls[0]).toContain('FROM estoque_movimento')
    expect(sqls[1]).toContain('FOR UPDATE')
    expect(sqls[2]).toContain('UPDATE estoque SET quantidade = quantidade - $2')
    expect(sqls[3]).toContain('INSERT INTO estoque_movimento')
  })

  it('o lock vem antes do UPDATE — duas vendas do mesmo SKU serializam', async () => {
    // Sem o FOR UPDATE, as duas leem o mesmo saldo e as duas se acham
    // autorizadas a vender a última peça.
    const { banco, sqls } = bancoFalso({
      saldo: [{ quantidade: '2.0000' }],
      update: [{ quantidade: '0.0000' }],
    })

    await new EstoquePostgresRepository(banco).baixar(ENTRADA)

    expect(sqls.findIndex(s => s.includes('FOR UPDATE'))).toBeLessThan(
      sqls.findIndex(s => s.includes('UPDATE estoque SET'))
    )
  })

  it('o movimento grava a identidade que impede a baixa dupla', async () => {
    const { banco, valores, sqls } = bancoFalso({
      saldo: [{ quantidade: '10.0000' }],
      update: [{ quantidade: '8.0000' }],
    })

    await new EstoquePostgresRepository(banco).baixar(ENTRADA)

    const indice = sqls.findIndex(s => s.includes('INSERT INTO estoque_movimento'))
    expect(valores[indice]).toEqual(['VENDA-2026-0001', 1, 'SKU-001-PRETO-M', 2, 8])
  })
})

describe('EstoquePostgresRepository — idempotência', () => {
  it('movimento já registrado devolve o saldo gravado e não subtrai de novo', async () => {
    // O caso real: o UPDATE efetivou e a conexão caiu antes da resposta. Sem
    // esta checagem, a retentativa do motor tiraria mais duas peças.
    const { banco, sqls } = bancoFalso({
      movimento: [{ quantidade: '2.0000', saldo_apos: '8.0000' }],
    })

    const baixa = await new EstoquePostgresRepository(banco).baixar(ENTRADA)

    expect(baixa).toEqual({
      sku: 'SKU-001-PRETO-M',
      numeroItem: 1,
      quantidade: 2,
      saldoAnterior: 10,
      saldoAtual: 8,
      jaAplicada: true,
    })
    expect(sqls).toHaveLength(1)
    expect(sqls.some(s => s.includes('UPDATE estoque'))).toBe(false)
  })

  it('reconstrói o saldo anterior sem arrastar ruído de ponto flutuante', async () => {
    const { banco } = bancoFalso({
      movimento: [{ quantidade: '0.1000', saldo_apos: '0.2000' }],
    })

    const baixa = await new EstoquePostgresRepository(banco).baixar(ENTRADA)

    expect(baixa.saldoAnterior).toBe(0.3)
  })
})

describe('EstoquePostgresRepository — recusas', () => {
  it('SKU fora do controle de estoque é SKU_SEM_ESTOQUE', async () => {
    const { banco } = bancoFalso({ saldo: [] })

    await expect(
      new EstoquePostgresRepository(banco).baixar(ENTRADA)
    ).rejects.toBeInstanceOf(SkuSemEstoqueError)
  })

  it('saldo menor que o vendido é ESTOQUE_INSUFICIENTE, com os números', async () => {
    const { banco } = bancoFalso({ saldo: [{ quantidade: '1.0000' }] })

    await expect(
      new EstoquePostgresRepository(banco).baixar(ENTRADA)
    ).rejects.toThrow(
      'Estoque insuficiente para SKU-001-PRETO-M: solicitado 2, disponível 1'
    )
  })

  it('saldo exatamente igual ao vendido é aceito — zera, não recusa', async () => {
    const { banco } = bancoFalso({
      saldo: [{ quantidade: '2.0000' }],
      update: [{ quantidade: '0.0000' }],
    })

    await expect(
      new EstoquePostgresRepository(banco).baixar(ENTRADA)
    ).resolves.toMatchObject({ saldoAtual: 0 })
  })

  it('as duas recusas são distintas — a ação corretiva é outra', async () => {
    const semCadastro = bancoFalso({ saldo: [] })
    const semSaldo = bancoFalso({ saldo: [{ quantidade: '0.0000' }] })

    await expect(
      new EstoquePostgresRepository(semCadastro.banco).baixar(ENTRADA)
    ).rejects.toBeInstanceOf(SkuSemEstoqueError)
    await expect(
      new EstoquePostgresRepository(semSaldo.banco).baixar(ENTRADA)
    ).rejects.toBeInstanceOf(EstoqueInsuficienteError)
  })

  it('falha do banco sobe como BancoIndisponivelError, que é retentável', async () => {
    const { banco } = bancoFalso({
      erro: new BancoIndisponivelError('Falha ao acessar o Postgres: timeout'),
    })

    await expect(
      new EstoquePostgresRepository(banco).baixar(ENTRADA)
    ).rejects.toBeInstanceOf(BancoIndisponivelError)
  })
})
