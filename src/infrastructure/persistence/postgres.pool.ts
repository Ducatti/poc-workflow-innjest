import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import type { DatabaseProbe } from '../../application/ports/database-probe.js'
import type { Logger } from '../../application/ports/logger.js'
import {
  BancoConflitoError,
  BancoIndisponivelError,
} from '../../domain/errors/domain.errors.js'

export interface PostgresConfig {
  readonly url: string
}

/**
 * A superfície de banco que os repositórios enxergam: SQL parametrizado e nada
 * mais. Sem `Pool`, sem `PoolClient`, sem `QueryResult` — assim um repositório
 * não consegue abrir conexão por fora da transação nem vazar tipo do driver.
 */
export interface Consulta {
  query<R extends QueryResultRow = QueryResultRow>(
    sql: string,
    valores?: readonly unknown[]
  ): Promise<R[]>
}

export interface Banco extends Consulta {
  /**
   * Executa `fn` numa transação. Commit no retorno, rollback em qualquer
   * exceção — inclusive nas de domínio, que é o que garante que uma baixa de
   * estoque recusada não deixe o movimento gravado.
   */
  transacao<T>(fn: (tx: Consulta) => Promise<T>): Promise<T>
}

export interface PostgresAdapter extends DatabaseProbe, Banco {
  /** Fechado no shutdown; sem isto o processo não termina de graça. */
  close(): Promise<void>
}

/**
 * Classe 23 do SQLSTATE: violação de integridade — chave duplicada, FK órfã,
 * `NOT NULL`, `CHECK`, exclusão.
 *
 * É a **única** classe que vale a pena distinguir aqui, e por um motivo
 * específico: ela é determinística. Retentar manda o mesmo dado e recebe a mesma
 * recusa. Todas as demais (conexão, permissão, sintaxe) ou são transitórias ou
 * são raras o bastante para não valer o risco de classificar errado — marcar um
 * failover de banco como não-retentável perde a venda que o retry teria salvo.
 */
const CLASSE_INTEGRIDADE = '23'

function sqlstateDe(erro: unknown): string | undefined {
  if (typeof erro !== 'object' || erro === null) return undefined
  const { code } = erro as { code?: unknown }
  return typeof code === 'string' ? code : undefined
}

/**
 * Erro do driver → erro de domínio, com a política de retry certa.
 *
 * A mensagem original do Postgres é preservada nos dois casos: é o que
 * diagnostica, e ela não carrega dado de terceiro — só nome de constraint.
 */
function comoFalhaDeBanco(erro: unknown): never {
  const mensagem = erro instanceof Error ? erro.message : String(erro)
  const sqlstate = sqlstateDe(erro)

  if (sqlstate?.startsWith(CLASSE_INTEGRIDADE)) {
    throw new BancoConflitoError(
      `Postgres recusou o dado (${sqlstate}): ${mensagem}`
    )
  }

  throw new BancoIndisponivelError(`Falha ao acessar o Postgres: ${mensagem}`)
}

function consultaSobre(
  executor: Pick<Pool | PoolClient, 'query'>
): Consulta {
  return {
    async query<R extends QueryResultRow = QueryResultRow>(
      sql: string,
      valores: readonly unknown[] = []
    ): Promise<R[]> {
      try {
        const resultado = await executor.query<R>(sql, [...valores])
        return resultado.rows
      } catch (erro) {
        return comoFalhaDeBanco(erro)
      }
    },
  }
}

/**
 * Pool do Postgres, exposto como probe de readiness e como acesso a dados.
 *
 * Na spec 001 o banco subia provisionado e só respondia `SELECT 1` (ADR-006).
 * A spec 002 é o caso de uso concreto que faltava para escolher: SQL puro sobre
 * o `pg`, sem ORM (ADR-013). O `ping` continua onde estava, e continua sendo o
 * que faz credencial e DNS falharem no boot em vez de na primeira venda.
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

  const direto = consultaSobre(pool)

  return {
    query: direto.query,

    async transacao<T>(fn: (tx: Consulta) => Promise<T>): Promise<T> {
      let cliente: PoolClient
      try {
        cliente = await pool.connect()
      } catch (erro) {
        return comoFalhaDeBanco(erro)
      }

      try {
        await cliente.query('BEGIN')
        const resultado = await fn(consultaSobre(cliente))
        await cliente.query('COMMIT')
        return resultado
      } catch (erro) {
        // O rollback pode falhar por conta própria (conexão já morta). Se
        // deixarmos essa falha subir, ela mascara a causa real.
        await cliente.query('ROLLBACK').catch((falha: unknown) => {
          logger.warn('Rollback falhou', { err: String(falha) })
        })
        throw erro
      } finally {
        cliente.release()
      }
    },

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
