import {
  createNotaFiscal,
  type CreateNotaFiscalInput,
} from '../../domain/entities/nota-fiscal.js'
import type { IntegrationQueue } from '../ports/integration-queue.js'
import type { Logger } from '../ports/logger.js'

export interface RegistrarRetornoFiscalInput {
  readonly nota: CreateNotaFiscalInput
}

export interface RegistrarRetornoFiscalOutput {
  readonly vendaId: string
  readonly status: string
  readonly eventId: string
}

/**
 * Recebe o veredito do autorizador fiscal e o publica como sinal, acordando a
 * run que está suspensa naquela venda (UC-04).
 *
 * Este use case é o **lado de fora** da espera: um webhook que qualquer
 * autorizador consegue chamar, sem saber que existe motor de workflow do outro
 * lado. Foi por isso que o retorno virou HTTP e não um `inngest.send` publicado
 * pelo emissor — acoplar o autorizador fiscal ao Inngest trocaria uma
 * integração trivial por uma dependência de infraestrutura nossa (ADR-012).
 *
 * Valida antes de publicar: um retorno malformado vira 400 na hora, para quem
 * chamou corrigir. Se passasse direto, a run acordaria e falharia no
 * `aguardar-nota-fiscal` — barulho no lugar errado, longe de quem tem a
 * informação para consertar.
 */
export class RegistrarRetornoFiscalUseCase {
  constructor(
    private readonly queue: IntegrationQueue,
    private readonly logger: Logger
  ) {}

  async execute(
    input: RegistrarRetornoFiscalInput
  ): Promise<RegistrarRetornoFiscalOutput> {
    const nota = createNotaFiscal(input.nota)

    const { eventId } = await this.queue.publicarRetornoFiscal({
      vendaId: nota.vendaId,
      nota: input.nota,
    })

    this.logger.info('Retorno do autorizador fiscal publicado', {
      vendaId: nota.vendaId,
      status: nota.status,
      chaveAcesso: nota.chaveAcesso,
      eventId,
    })

    return { vendaId: nota.vendaId, status: nota.status, eventId }
  }
}
