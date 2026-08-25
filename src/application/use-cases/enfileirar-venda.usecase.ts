import type { CreateVendaInput } from '../../domain/entities/venda.js'
import type { IntegrationQueue } from '../ports/integration-queue.js'
import type { Logger } from '../ports/logger.js'

export interface EnfileirarVendaUseCaseInput {
  /** Opcional: se o PDV não informar, o `Venda_Id` é usado. Ver abaixo. */
  readonly requestId?: string
  readonly callbackUrl: string
  readonly venda: CreateVendaInput
}

export interface EnfileirarVendaOutput {
  readonly requestId: string
  readonly eventId: string
  readonly vendaId: string
  readonly itens: number
}

/**
 * Publica a venda e devolve na hora — nada foi persistido nem emitido ainda.
 *
 * **O default do `requestId` é o `Venda_Id`, e não um UUID.** É a diferença
 * relevante em relação à ingestão de produtos, e vale a explicação: o
 * `requestId` é a chave de idempotência da run (24h no motor). Num lote de
 * catálogo, dois envios do mesmo payload sem id são duas integrações
 * legítimas — reintegrar um artigo é inofensivo. Numa venda, não: o mesmo
 * cupom enviado duas vezes por retry de rede do PDV emitiria **dois**
 * documentos fiscais e baixaria o estoque em dobro.
 *
 * Como a venda já tem chave de negócio única, ela é o default certo. Um PDV que
 * queira reprocessar de propósito manda um `requestId` explícito.
 */
export class EnfileirarVendaUseCase {
  constructor(
    private readonly queue: IntegrationQueue,
    private readonly logger: Logger
  ) {}

  async execute(
    input: EnfileirarVendaUseCaseInput
  ): Promise<EnfileirarVendaOutput> {
    const vendaId = input.venda.Venda_Id?.trim() ?? ''
    const requestId = input.requestId?.trim() || vendaId
    const itens = input.venda.Itens?.length ?? 0

    const { eventId } = await this.queue.enfileirarVenda({
      requestId,
      callbackUrl: input.callbackUrl,
      venda: input.venda,
    })

    this.logger.info('Venda enfileirada', {
      requestId,
      eventId,
      vendaId,
      itens,
    })

    return { requestId, eventId, vendaId, itens }
  }
}
