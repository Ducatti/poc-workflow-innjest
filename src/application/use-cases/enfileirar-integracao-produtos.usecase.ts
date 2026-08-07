import {
  contarItensRecebidos,
  type CreateArtigoInput,
} from '../../domain/entities/artigo.js'
import type { IntegrationQueue } from '../ports/integration-queue.js'
import type { Logger } from '../ports/logger.js'

export interface EnfileirarIntegracaoProdutosInput {
  /** Opcional: se o cliente não informar, um UUID é gerado e devolvido. */
  readonly requestId?: string
  readonly callbackUrl: string
  readonly artigos: readonly CreateArtigoInput[]
}

export interface EnfileirarIntegracaoProdutosOutput {
  readonly requestId: string
  readonly eventId: string
  readonly artigos: number
  readonly skus: number
}

/**
 * Publica a integração de produtos e devolve na hora — nada foi integrado ainda.
 *
 * O `requestId` é a chave de idempotência da run (24h no motor de workflow). Ser
 * gerado aqui quando ausente garante que ela **sempre** exista: um cliente que
 * reenvia um POST por timeout de rede não dispara integração dobrada se mandar o
 * mesmo id, e um cliente que não manda id nenhum ainda tem uma run rastreável.
 */
export class EnfileirarIntegracaoProdutosUseCase {
  constructor(
    private readonly queue: IntegrationQueue,
    private readonly logger: Logger,
    private readonly novoId: () => string = () => crypto.randomUUID()
  ) {}

  async execute(
    input: EnfileirarIntegracaoProdutosInput
  ): Promise<EnfileirarIntegracaoProdutosOutput> {
    const requestId = input.requestId?.trim() || this.novoId()
    const artigos = input.artigos.length
    const skus = contarItensRecebidos(input.artigos) - artigos

    const { eventId } = await this.queue.enfileirarProdutos({
      requestId,
      callbackUrl: input.callbackUrl,
      artigos: input.artigos,
    })

    this.logger.info('Integração de produtos enfileirada', {
      requestId,
      eventId,
      artigos,
      skus,
    })

    return { requestId, eventId, artigos, skus }
  }
}
