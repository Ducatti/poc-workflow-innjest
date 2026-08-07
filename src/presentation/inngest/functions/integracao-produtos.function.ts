import type { Inngest } from 'inngest'
import type { Logger } from '../../../application/ports/logger.js'
import type { IntegrarProdutosUseCase } from '../../../application/use-cases/integrar-produtos.usecase.js'
import { toInngestError } from '../error-mapper.js'
import { produtosRecebidos } from '../events.js'
import { toStepRunner } from '../step-runner.js'
import { logarFalhaDeWorkflow } from './on-failure.js'

export const ID_FUNCAO_PRODUTOS = 'integracao-produtos'

/** Cada passo tem seu próprio contador: 3 retentativas = 4 tentativas. */
export const RETENTATIVAS = 3

/** Protege o core de um lote grande, e demonstra a feature no painel. */
export const CONCORRENCIA = 5

export interface IntegracaoProdutosFunctionDeps {
  client: Inngest
  integrarProdutos: IntegrarProdutosUseCase
  logger: Logger
}

/**
 * Workflow de integração de artigos e SKUs (UC-01).
 *
 * O handler é fino de propósito: recebe o evento, monta o `StepRunner` e delega.
 * Toda a orquestração — ordem, aborto de SKU órfão, callback — está no use case,
 * que é testável sem motor de workflow nenhum (ADR-001).
 *
 * Configuração de v4: `triggers` vai **dentro** do primeiro argumento. Em v3 era
 * o segundo parâmetro, e é o erro mais comum ao copiar exemplo antigo.
 */
export function integracaoProdutosFunction({
  client,
  integrarProdutos,
  logger,
}: IntegracaoProdutosFunctionDeps) {
  return client.createFunction(
    {
      id: ID_FUNCAO_PRODUTOS,
      name: 'Integração de Artigos/SKUs',
      triggers: [produtosRecebidos],
      retries: RETENTATIVAS,
      // Reenvio do mesmo requestId dentro de 24h não integra duas vezes (RF-04).
      idempotency: 'event.data.requestId',
      concurrency: { limit: CONCORRENCIA },
      // Sem isto, falha após todas as retentativas fica só na UI (RF-24).
      onFailure: logarFalhaDeWorkflow(
        logger,
        'Workflow de produtos falhou após as retentativas'
      ),
    },
    async ({ event, step, runId }) => {
      try {
        const resultado = await integrarProdutos.execute(
          {
            requestId: event.data.requestId,
            callbackUrl: event.data.callbackUrl,
            artigos: event.data.artigos,
            runId,
          },
          toStepRunner(step)
        )

        // O retorno da função aparece na UI: é o resumo que se lê primeiro.
        return {
          requestId: event.data.requestId,
          recebidos: resultado.recebidos,
          integrados: resultado.integrados,
          falhas: resultado.falhas.length,
        }
      } catch (erro) {
        // `PayloadInvalidoError` sai do use case por fora dos passos e precisa
        // virar `NonRetriableError` antes de deixar a função — senão o motor
        // retenta quatro vezes um payload que não vai melhorar (RF-08).
        throw toInngestError(erro)
      }
    }
  )
}
