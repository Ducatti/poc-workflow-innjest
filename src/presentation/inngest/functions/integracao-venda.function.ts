import type { Inngest } from 'inngest'
import type { Logger } from '../../../application/ports/logger.js'
import type { IntegrarVendaUseCase } from '../../../application/use-cases/integrar-venda.usecase.js'
import { toInngestError } from '../error-mapper.js'
import { vendaRecebida } from '../events.js'
import { toStepRunner } from '../step-runner.js'
import { logarFalhaDeWorkflow } from './on-failure.js'

export const ID_FUNCAO_VENDA = 'integracao-venda'

/** Cada passo tem seu próprio contador: 3 retentativas = 4 tentativas. */
export const RETENTATIVAS = 3

/**
 * Mais alta que a dos produtos: uma venda é um documento pequeno, e o gargalo é
 * a espera pelo autorizador — que não consome execução nenhuma. Estrangular
 * aqui só atrasaria o cupom do próximo cliente na fila do caixa.
 */
export const CONCORRENCIA = 20

export interface IntegracaoVendaFunctionDeps {
  client: Inngest
  integrarVenda: IntegrarVendaUseCase
  logger: Logger
}

/**
 * Workflow de venda: persistir, emitir documento fiscal e baixar estoque (UC-03).
 *
 * O handler continua fino: recebe o evento, monta o `StepRunner` e delega. A
 * espera pelo retorno fiscal — que é o que este workflow tem de novo — mora no
 * use case, atrás de `StepRunner.waitFor`, e é testável sem motor nenhum.
 *
 * `idempotency` no `requestId`, que por default é o próprio `Venda_Id`: o
 * mesmo cupom reenviado por retry de rede do PDV não pode emitir dois
 * documentos fiscais nem baixar estoque em dobro.
 */
export function integracaoVendaFunction({
  client,
  integrarVenda,
  logger,
}: IntegracaoVendaFunctionDeps) {
  return client.createFunction(
    {
      id: ID_FUNCAO_VENDA,
      name: 'Integração de Venda',
      triggers: [vendaRecebida],
      retries: RETENTATIVAS,
      idempotency: 'event.data.requestId',
      concurrency: { limit: CONCORRENCIA },
      // Sem isto, falha após todas as retentativas fica só na UI.
      onFailure: logarFalhaDeWorkflow(
        logger,
        'Workflow de venda falhou após as retentativas'
      ),
    },
    async ({ event, step, runId }) => {
      try {
        const resultado = await integrarVenda.execute(
          {
            requestId: event.data.requestId,
            callbackUrl: event.data.callbackUrl,
            venda: event.data.venda,
            runId,
          },
          toStepRunner(step)
        )

        // O retorno da função aparece na UI: é o resumo que se lê primeiro, e
        // por isso traz a nota — é a informação que o operador procura.
        return {
          requestId: event.data.requestId,
          vendaId: resultado.vendaId,
          notaFiscal: resultado.notaFiscal,
          recebidos: resultado.recebidos,
          integrados: resultado.integrados,
          falhas: resultado.falhas.length,
        }
      } catch (erro) {
        // `VendaInvalidaError`, `NotaFiscalNaoRetornouError` e afins saem do use
        // case por fora dos passos e precisam virar `NonRetriableError` antes de
        // deixar a função — senão o motor retenta quatro vezes um payload que
        // não vai melhorar, ou uma espera que já estourou.
        throw toInngestError(erro)
      }
    }
  )
}
