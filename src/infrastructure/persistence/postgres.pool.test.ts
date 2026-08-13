import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import {
  BancoConflitoError,
  BancoIndisponivelError,
} from '../../domain/errors/domain.errors.js'
import { createLoggerSpy } from '../../test/fakes.js'
import { createPostgresAdapter } from './postgres.pool.js'

type Handler = (erro: Error) => void

function poolFalso({
  queryFalha,
  clienteFalha,
  rollbackFalha,
}: {
  queryFalha?: Error
  /** Falha ao pegar conexão do pool. */
  clienteFalha?: Error
  rollbackFalha?: Error
} = {}) {
  const handlers: Handler[] = []
  const comandos: string[] = []
  const release = vi.fn()

  const cliente = {
    query: vi.fn(async (sql: string) => {
      comandos.push(sql)
      if (sql === 'ROLLBACK' && rollbackFalha) throw rollbackFalha
      if (sql !== 'BEGIN' && sql !== 'COMMIT' && sql !== 'ROLLBACK' && queryFalha) {
        throw queryFalha
      }
      return { rows: [{ ok: 1 }] }
    }),
    release,
  }

  const pool = {
    query: vi.fn(async () => {
      if (queryFalha) throw queryFalha
      return { rows: [{ '?column?': 1 }] }
    }),
    connect: vi.fn(async () => {
      if (clienteFalha) throw clienteFalha
      return cliente
    }),
    end: vi.fn(async () => undefined),
    on: vi.fn((_evento: string, handler: Handler) => {
      handlers.push(handler)
      return pool
    }),
  }

  return {
    pool,
    cliente,
    comandos,
    release,
    dispararErroDeSocket: (erro: Error) => handlers.forEach(h => h(erro)),
  }
}

function adaptador(pool: unknown, logger = createLoggerSpy()) {
  return createPostgresAdapter(CONFIG, logger, () => pool as Pool)
}

const CONFIG = { url: 'postgres://poc:poc@postgres:5432/poc' }

describe('createPostgresAdapter', () => {
  it('ping devolve true quando o SELECT 1 passa', async () => {
    const { pool } = poolFalso()
    const adapter = createPostgresAdapter(
      CONFIG,
      createLoggerSpy(),
      () => pool as unknown as Pool
    )

    await expect(adapter.ping()).resolves.toBe(true)
    expect(pool.query).toHaveBeenCalledWith('SELECT 1')
  })

  it('ping devolve false em vez de lançar — 503 e não 500', async () => {
    const logger = createLoggerSpy()
    const { pool } = poolFalso({ queryFalha: new Error('ECONNREFUSED') })
    const adapter = createPostgresAdapter(
      CONFIG,
      logger,
      () => pool as unknown as Pool
    )

    await expect(adapter.ping()).resolves.toBe(false)
    expect(logger.warn).toHaveBeenCalledWith(
      'Ping no Postgres falhou',
      expect.objectContaining({ err: expect.stringContaining('ECONNREFUSED') })
    )
  })

  it('registra o pool com a connection string do config', () => {
    const { pool } = poolFalso()
    const criarPool = vi.fn(() => pool as unknown as Pool)

    createPostgresAdapter(CONFIG, createLoggerSpy(), criarPool)

    expect(criarPool).toHaveBeenCalledWith(CONFIG.url)
  })

  it('erro em cliente ocioso é logado, não derruba o processo', () => {
    const logger = createLoggerSpy()
    const { pool, dispararErroDeSocket } = poolFalso()
    createPostgresAdapter(CONFIG, logger, () => pool as unknown as Pool)

    expect(() =>
      dispararErroDeSocket(new Error('socket hang up'))
    ).not.toThrow()
    expect(logger.error).toHaveBeenCalledWith(
      'Erro em cliente ocioso do pool',
      expect.objectContaining({ err: expect.stringContaining('socket hang up') })
    )
  })

  it('close encerra o pool', async () => {
    const { pool } = poolFalso()
    const adapter = createPostgresAdapter(
      CONFIG,
      createLoggerSpy(),
      () => pool as unknown as Pool
    )

    await adapter.close()

    expect(pool.end).toHaveBeenCalled()
  })
})

describe('createPostgresAdapter — query', () => {
  it('devolve só as linhas: o tipo do driver não vaza para o repositório', async () => {
    const { pool } = poolFalso()

    await expect(adaptador(pool).query('SELECT 1')).resolves.toEqual([
      { '?column?': 1 },
    ])
  })

  it('erro do driver vira BancoIndisponivelError, que é retentável', async () => {
    const { pool } = poolFalso({ queryFalha: new Error('ECONNRESET') })

    await expect(adaptador(pool).query('SELECT 1')).rejects.toBeInstanceOf(
      BancoIndisponivelError
    )
  })

  it('a mensagem original do Postgres é preservada — é o que diagnostica', async () => {
    const { pool } = poolFalso({ queryFalha: new Error('ECONNRESET') })

    await expect(adaptador(pool).query('SELECT 1')).rejects.toThrow(
      'Falha ao acessar o Postgres: ECONNRESET'
    )
  })
})

/**
 * A distinção que a demo cobrou. O emissor falso reiniciou, reemitiu uma chave
 * de acesso já usada, e o índice único recusou — mas como todo erro do driver
 * virava `BANCO_INDISPONIVEL`, o passo queimou quatro tentativas num `INSERT`
 * que jamais passaria, e ainda reportou "banco fora do ar" para um banco
 * saudável.
 */
describe('createPostgresAdapter — integridade x indisponibilidade', () => {
  function erroDoDriver(sqlstate: string, mensagem: string): Error {
    return Object.assign(new Error(mensagem), { code: sqlstate })
  }

  it.each([
    ['23505', 'duplicate key value violates unique constraint'],
    ['23503', 'insert or update violates foreign key constraint'],
    ['23502', 'null value in column violates not-null constraint'],
    ['23514', 'new row violates check constraint'],
  ])('SQLSTATE %s é BANCO_CONFLITO — não adianta retentar', async (sqlstate, msg) => {
    const { pool } = poolFalso({ queryFalha: erroDoDriver(sqlstate, msg) })

    await expect(adaptador(pool).query('INSERT …')).rejects.toBeInstanceOf(
      BancoConflitoError
    )
  })

  it('mantém o SQLSTATE e a mensagem do Postgres na tradução', async () => {
    const { pool } = poolFalso({
      queryFalha: erroDoDriver(
        '23505',
        'duplicate key value violates unique constraint "nota_fiscal_chave_acesso_idx"'
      ),
    })

    await expect(adaptador(pool).query('INSERT …')).rejects.toThrow(
      /Postgres recusou o dado \(23505\).*nota_fiscal_chave_acesso_idx/
    )
  })

  it.each([
    ['08006', 'connection failure'],
    ['57P01', 'terminating connection due to administrator command'],
    ['53300', 'too many connections'],
    ['42601', 'syntax error at or near'],
  ])(
    'SQLSTATE %s continua BANCO_INDISPONIVEL — só a classe 23 é determinística',
    async (sqlstate, msg) => {
      // Deliberado: um erro de sintaxe (42601) também retenta. Classificar cada
      // classe do SQLSTATE traz mais risco de errar do que ganho, e o custo de
      // marcar um failover como não-retentável é perder a venda.
      const { pool } = poolFalso({ queryFalha: erroDoDriver(sqlstate, msg) })

      await expect(adaptador(pool).query('SELECT 1')).rejects.toBeInstanceOf(
        BancoIndisponivelError
      )
    }
  )

  it('erro sem SQLSTATE é indisponibilidade — é o caso do socket cru', async () => {
    const { pool } = poolFalso({ queryFalha: new Error('socket hang up') })

    await expect(adaptador(pool).query('SELECT 1')).rejects.toBeInstanceOf(
      BancoIndisponivelError
    )
  })

  it('conflito dentro da transação faz ROLLBACK, como qualquer outro erro', async () => {
    const { pool, comandos } = poolFalso({
      queryFalha: erroDoDriver('23505', 'duplicate key'),
    })

    await expect(
      adaptador(pool).transacao(async tx => tx.query('INSERT …'))
    ).rejects.toBeInstanceOf(BancoConflitoError)

    expect(comandos).toEqual(['BEGIN', 'INSERT …', 'ROLLBACK'])
  })
})

describe('createPostgresAdapter — transacao', () => {
  it('envolve o trabalho em BEGIN/COMMIT e devolve o resultado', async () => {
    const { pool, comandos } = poolFalso()

    const resultado = await adaptador(pool).transacao(async tx => {
      await tx.query('INSERT INTO venda DEFAULT VALUES')
      return 'feito'
    })

    expect(resultado).toBe('feito')
    expect(comandos).toEqual([
      'BEGIN',
      'INSERT INTO venda DEFAULT VALUES',
      'COMMIT',
    ])
  })

  it('erro de domínio faz ROLLBACK e sobe intacto', async () => {
    // É isto que garante que uma baixa de estoque recusada não deixe o
    // movimento gravado.
    const { pool, comandos } = poolFalso()
    const recusa = new Error('estoque insuficiente')

    await expect(
      adaptador(pool).transacao(async () => {
        throw recusa
      })
    ).rejects.toBe(recusa)

    expect(comandos).toEqual(['BEGIN', 'ROLLBACK'])
  })

  it('devolve a conexão ao pool nos dois caminhos', async () => {
    const feliz = poolFalso()
    await adaptador(feliz.pool).transacao(async () => 1)
    expect(feliz.release).toHaveBeenCalledTimes(1)

    const triste = poolFalso()
    await expect(
      adaptador(triste.pool).transacao(async () => {
        throw new Error('x')
      })
    ).rejects.toThrow()
    expect(triste.release).toHaveBeenCalledTimes(1)
  })

  it('rollback que falha não mascara a causa real', async () => {
    // Conexão já morta faz o ROLLBACK estourar por conta própria. Deixar essa
    // falha subir esconderia o erro que de fato interrompeu a transação.
    const logger = createLoggerSpy()
    const { pool } = poolFalso({ rollbackFalha: new Error('conexão morta') })

    await expect(
      adaptador(pool, logger).transacao(async () => {
        throw new Error('causa real')
      })
    ).rejects.toThrow('causa real')

    expect(logger.warn).toHaveBeenCalledWith(
      'Rollback falhou',
      expect.objectContaining({ err: expect.stringContaining('conexão morta') })
    )
  })

  it('falha ao pegar conexão também vira BancoIndisponivelError', async () => {
    const { pool } = poolFalso({ clienteFalha: new Error('pool esgotado') })

    await expect(
      adaptador(pool).transacao(async () => 1)
    ).rejects.toBeInstanceOf(BancoIndisponivelError)
  })
})
