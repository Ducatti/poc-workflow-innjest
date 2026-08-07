import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { createLoggerSpy } from '../../test/fakes.js'
import { createPostgresAdapter } from './postgres.pool.js'

type Handler = (erro: Error) => void

function poolFalso({
  queryFalha,
}: { queryFalha?: Error } = {}) {
  const handlers: Handler[] = []
  const pool = {
    query: vi.fn(async () => {
      if (queryFalha) throw queryFalha
      return { rows: [{ '?column?': 1 }] }
    }),
    end: vi.fn(async () => undefined),
    on: vi.fn((_evento: string, handler: Handler) => {
      handlers.push(handler)
      return pool
    }),
  }

  return { pool, dispararErroDeSocket: (erro: Error) => handlers.forEach(h => h(erro)) }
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
