import type { Logger } from '../../../application/ports/logger.js'

/**
 * Handler de `onFailure`: chamado quando a função esgota **todas** as
 * retentativas (RF-24).
 *
 * Extraído da configuração da função para poder ser testado direto. Sem ele, uma
 * run que morre depois de quatro tentativas fica apenas na UI do Inngest — e
 * ninguém descobre pelo log da aplicação, que é onde o alerta olha.
 */
export interface FalhaDeWorkflow {
  event: { data: { run_id: string; event?: { data?: { requestId?: string } } } }
  error: Error
}

export function logarFalhaDeWorkflow(logger: Logger, mensagem: string) {
  return ({ event, error }: FalhaDeWorkflow): void => {
    logger.error(mensagem, {
      runId: event.data.run_id,
      // O requestId do evento original: é por ele que se correlaciona com o 202
      // devolvido ao cliente.
      requestId: event.data.event?.data?.requestId,
      err: error.message,
    })
  }
}
