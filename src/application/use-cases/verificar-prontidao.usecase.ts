import type { DatabaseProbe } from '../ports/database-probe.js'
import type { Logger } from '../ports/logger.js'

export type EstadoDependencia = 'up' | 'down'

export interface Prontidao {
  readonly pronto: boolean
  readonly checks: Readonly<Record<string, EstadoDependencia>>
}

/**
 * Readiness: as dependências respondem?
 *
 * Distinto do liveness (`/health`), que só diz que o processo está de pé. A
 * separação existe porque um orquestrador que mata o container por causa de banco
 * fora do ar transforma indisponibilidade de dependência em indisponibilidade da
 * aplicação.
 *
 * Nunca lança: probe que estoura viraria 500 onde 503 é a resposta correta.
 */
export class VerificarProntidaoUseCase {
  constructor(
    private readonly database: DatabaseProbe,
    private readonly logger: Logger
  ) {}

  async execute(): Promise<Prontidao> {
    const postgres = (await this.database.ping()) ? 'up' : 'down'

    if (postgres === 'down') {
      this.logger.warn('Readiness: postgres não respondeu')
    }

    return { pronto: postgres === 'up', checks: { postgres } }
  }
}
