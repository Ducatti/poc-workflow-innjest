import type { ClientCallbackGateway } from '../../application/ports/client-callback.gateway.js'
import type { Logger } from '../../application/ports/logger.js'
import type { RelatorioFalhas } from '../../domain/entities/integracao-resultado.js'
import { ERROS_DO_CALLBACK, postJson } from './fetch-json.js'

export interface ClientCallbackConfig {
  readonly timeoutMs: number
}

export const USER_AGENT = 'poc-workflow-inngest/1.0'

/**
 * Adaptador do callback de erro para o cliente.
 *
 * Reusa a mesma **política** de status do core (`postJson`), então 4xx é
 * não-retentável — URL ou formato errado não melhora com nova tentativa — e
 * 5xx/timeout é retentável. Mas com **códigos próprios**
 * (`CALLBACK_INDISPONIVEL`/`CALLBACK_REJEITADO`): reportar falha de callback como
 * `CORE_INDISPONIVEL` faria o alerta apontar para o core, que está saudável.
 *
 * Sem estado: a URL chega por parâmetro, porque vem no envelope de cada
 * requisição.
 */
export class ClientCallbackHttpGateway implements ClientCallbackGateway {
  constructor(
    private readonly config: ClientCallbackConfig,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async notificarFalhas(
    callbackUrl: string,
    relatorio: RelatorioFalhas
  ): Promise<void> {
    this.logger.info('Chamando callback do cliente', {
      callbackUrl,
      requestId: relatorio.requestId,
      runId: relatorio.runId,
      status: relatorio.status,
      falhas: relatorio.falhas.length,
    })

    await postJson({
      url: callbackUrl,
      body: relatorio,
      timeoutMs: this.config.timeoutMs,
      erros: ERROS_DO_CALLBACK,
      headers: { 'user-agent': USER_AGENT },
      fetchImpl: this.fetchImpl,
    })
  }
}
