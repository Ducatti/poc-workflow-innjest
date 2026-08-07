import { Pool } from 'pg'
import type { Logger } from '../../application/ports/logger.js'
import type { DatabaseProbe } from '../../application/ports/database-probe.js'

export interface PostgresConfig {
  readonly url: string
}

export interface PostgresAdapter extends DatabaseProbe {
  /** Fechado no shutdown; sem isto o processo não termina de graça. */
  close(): Promise<void>
}

/**
 * Pool do Postgres exposto apenas como probe de readiness.
 *
 * Nesta fase o banco não é usado por nenhum dos dois workflows — ele sobe
 * provisionado para os workflows seguintes (decisão registrada na spec, ADR-006).
 * O `SELECT 1` existe para manter o encanamento verificado: credencial, rede e
 * DNS do compose falham aqui, no boot, em vez de aparecerem na primeira migration
 * meses depois.
 *
 * Não há repositório nem migration de propósito. Escolher Drizzle, Kysely ou
 * Prisma é decisão do próximo workflow, tomada com um caso de uso na mão.
 */
export function createPostgresAdapter(
  config: PostgresConfig,
  logger: Logger,
  criarPool: (url: string) => Pool = url => new Pool({ connectionString: url })
): PostgresAdapter {
  const pool = criarPool(config.url)

  // Sem este handler, erro de socket num cliente ocioso derruba o processo.
  pool.on('error', erro => {
    logger.error('Erro em cliente ocioso do pool', { err: String(erro) })
  })

  return {
    async ping() {
      try {
        await pool.query('SELECT 1')
        return true
      } catch (erro) {
        // Contrato do port: banco fora do ar é `false`, não exceção. Quem chama é
        // o readiness, e uma exceção aqui viraria 500 onde 503 é o correto.
        logger.warn('Ping no Postgres falhou', { err: String(erro) })
        return false
      }
    },

    async close() {
      await pool.end()
    },
  }
}
