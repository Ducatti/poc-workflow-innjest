import type { CreatePrecoInput } from '../../domain/entities/preco.js'
import type { IntegrationQueue } from '../ports/integration-queue.js'
import type { Logger } from '../ports/logger.js'

export interface EnfileirarIntegracaoPrecosInput {
  readonly requestId?: string
  readonly callbackUrl: string
  readonly precos: readonly CreatePrecoInput[]
}

export interface EnfileirarIntegracaoPrecosOutput {
  readonly requestId: string
  readonly eventId: string
  readonly precos: number
}

/** Ver a nota em [enfileirar-integracao-produtos.usecase.ts](enfileirar-integracao-produtos.usecase.ts). */
export class EnfileirarIntegracaoPrecosUseCase {
  constructor(
    private readonly queue: IntegrationQueue,
    private readonly logger: Logger,
    private readonly novoId: () => string = () => crypto.randomUUID()
  ) {}

  async execute(
    input: EnfileirarIntegracaoPrecosInput
  ): Promise<EnfileirarIntegracaoPrecosOutput> {
    const requestId = input.requestId?.trim() || this.novoId()

    const { eventId } = await this.queue.enfileirarPrecos({
      requestId,
      callbackUrl: input.callbackUrl,
      precos: input.precos,
    })

    this.logger.info('Integração de preços enfileirada', {
      requestId,
      eventId,
      precos: input.precos.length,
    })

    return { requestId, eventId, precos: input.precos.length }
  }
}
