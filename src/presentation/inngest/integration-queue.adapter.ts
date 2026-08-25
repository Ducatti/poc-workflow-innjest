import type {
  EnfileirarPrecosInput,
  EnfileirarProdutosInput,
  EnfileirarVendaInput,
  IntegrationQueue,
  PublicarRetornoFiscalInput,
} from '../../application/ports/integration-queue.js'
import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'
import {
  precosRecebidos,
  produtosRecebidos,
  retornoFiscalRecebido,
  vendaRecebida,
} from './events.js'

/** O mínimo do cliente que este adaptador usa — ver a nota em step-runner.ts. */
export interface EventSender {
  send(evento: unknown): Promise<{ ids: string[] }>
}

/**
 * Metade de saída do adaptador Inngest: publica o evento que dispara o workflow.
 *
 * Vive em `presentation/inngest/` junto com as funções, e não em
 * `infrastructure/`, porque o Inngest é bidirecional e as duas metades
 * compartilham cliente e definições de `eventType` — que o lint de camadas não
 * deixaria atravessar. A fronteira relevante é *o Inngest*, não a direção da
 * seta. Decisão registrada e aprovada em ADR-002.
 */
export class InngestIntegrationQueue implements IntegrationQueue {
  constructor(private readonly client: EventSender) {}

  async enfileirarProdutos(
    input: EnfileirarProdutosInput
  ): Promise<{ eventId: string }> {
    const { ids } = await this.client.send(
      produtosRecebidos.create({
        requestId: input.requestId,
        callbackUrl: input.callbackUrl,
        artigos: input.artigos as CreateArtigoInput[],
      })
    )

    return { eventId: primeiroId(ids) }
  }

  async enfileirarPrecos(
    input: EnfileirarPrecosInput
  ): Promise<{ eventId: string }> {
    const { ids } = await this.client.send(
      precosRecebidos.create({
        requestId: input.requestId,
        callbackUrl: input.callbackUrl,
        precos: input.precos as CreatePrecoInput[],
      })
    )

    return { eventId: primeiroId(ids) }
  }

  async enfileirarVenda(
    input: EnfileirarVendaInput
  ): Promise<{ eventId: string }> {
    const { ids } = await this.client.send(
      vendaRecebida.create({
        requestId: input.requestId,
        callbackUrl: input.callbackUrl,
        // A chave sobe para o topo do payload: é por ela que o retorno fiscal
        // reencontra esta run. Ver a nota em events.ts.
        vendaId: input.venda.Venda_Id,
        venda: input.venda,
      })
    )

    return { eventId: primeiroId(ids) }
  }

  async publicarRetornoFiscal(
    input: PublicarRetornoFiscalInput
  ): Promise<{ eventId: string }> {
    const { ids } = await this.client.send(
      retornoFiscalRecebido.create({
        vendaId: input.vendaId,
        nota: input.nota,
      })
    )

    return { eventId: primeiroId(ids) }
  }
}

/**
 * `send` aceita lote e devolve um id por evento. Mandamos um, então esperamos um
 * — mas devolver `''` em vez de estourar mantém a ingestão respondendo 202: o
 * evento **foi** publicado, e um id ausente é problema de observabilidade, não de
 * integração.
 */
function primeiroId(ids: readonly string[]): string {
  return ids[0] ?? ''
}
