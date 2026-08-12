import { Inngest } from 'inngest'
import type { Logger } from '../../application/ports/logger.js'

export interface InngestClientConfig {
  readonly appId: string
  readonly isDev: boolean
  readonly baseUrl: string
  readonly eventKey?: string
  readonly signingKey?: string
}

export type InngestClient = ReturnType<typeof createInngestClient>

/**
 * Cliente do Inngest.
 *
 * Em v4 as opções que antes ficavam no `serve()` — `signingKey`, `baseUrl`,
 * `logger`, `fetch` — moram **aqui**. Código copiado de exemplo v3 passa
 * `signingKey` para `serve()` e ela é silenciosamente ignorada.
 *
 * `isDev` é explícito porque o default de v4 é *cloud*: sem ele (ou sem
 * `INNGEST_DEV=1`), o SDK tenta a nuvem e falha por falta de chave.
 */
export function createInngestClient(
  config: InngestClientConfig,
  logger: Logger
): Inngest {
  return new Inngest({
    id: config.appId,
    isDev: config.isDev,
    baseUrl: config.baseUrl,
    eventKey: config.eventKey,
    signingKey: config.signingKey,
    // O port Logger tem exatamente a forma que o SDK espera, então os logs do
    // motor saem no mesmo formato estruturado do resto da aplicação.
    logger,
  })
}
