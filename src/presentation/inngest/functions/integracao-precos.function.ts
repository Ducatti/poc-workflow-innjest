import type { Inngest } from 'inngest'
import type { Logger } from '../../../application/ports/logger.js'
import type { IntegrarPrecosUseCase } from '../../../application/use-cases/integrar-precos.usecase.js'
import { toInngestError } from '../error-mapper.js'
import { precosRecebidos } from '../events.js'
import { toStepRunner } from '../step-runner.js'
import { logarFalhaDeWorkflow } from './on-failure.js'

export const ID_FUNCAO_PRECOS = 'integracao-precos'
export const RETENTATIVAS = 3

/** Maior que a de produtos: preço é uma chamada por item, sem hierarquia. */
export const CONCORRENCIA = 10

export interface IntegracaoPrecosFunctionDeps {
  client: Inngest
  integrarPrecos: IntegrarPrecosUseCase
  logger: Logger
}

/** Workflow de integração de tabela de preços (UC-02). */
export function integracaoPrecosFunction({
  client,
  integrarPrecos,
  logger,
}: IntegracaoPrecosFunctionDeps) {
  return client.createFunction(
    {
      id: ID_FUNCAO_PRECOS,
      name: 'Integração de Tabela de Preços',
      triggers: [precosRecebidos],
      retries: RETENTATIVAS,
      idempotency: 'event.data.requestId',
      concurrency: { limit: CONCORRENCIA },
      onFailure: logarFalhaDeWorkflow(
        logger,
        'Workflow de preços falhou após as retentativas'
      ),
    },
    async ({ event, step, runId }) => {
      try {
        const resultado = await integrarPrecos.execute(
          {
            requestId: event.data.requestId,
            callbackUrl: event.data.callbackUrl,
            precos: event.data.precos,
            runId,
          },
          toStepRunner(step)
        )

        return {
          requestId: event.data.requestId,
          recebidos: resultado.recebidos,
          integrados: resultado.integrados,
          falhas: resultado.falhas.length,
        }
      } catch (erro) {
        throw toInngestError(erro)
      }
    }
  )
}
