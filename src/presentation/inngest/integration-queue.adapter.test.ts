import { describe, expect, it, vi } from 'vitest'
import { CALLBACK_URL } from '../../test/fakes.js'
import { PAYLOAD_PRECOS, PAYLOAD_PRODUTOS } from '../../test/payloads.js'
import { EVENTO_PRECOS, EVENTO_PRODUTOS } from './events.js'
import {
  InngestIntegrationQueue,
  type EventSender,
} from './integration-queue.adapter.js'

interface EventoEnviado {
  name: string
  data: Record<string, unknown>
}

function clienteFalso(ids: string[] = ['evt-1']) {
  const enviados: EventoEnviado[] = []
  const client: EventSender = {
    send: vi.fn(async (evento: unknown) => {
      enviados.push(evento as EventoEnviado)
      return { ids }
    }),
  }

  return { client, enviados, queue: new InngestIntegrationQueue(client) }
}

describe('InngestIntegrationQueue', () => {
  it('publica produtos no evento certo, com o payload intacto', async () => {
    const { queue, enviados } = clienteFalso(['evt-99'])

    const saida = await queue.enfileirarProdutos({
      requestId: 'req-1',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida).toEqual({ eventId: 'evt-99' })
    expect(enviados[0].name).toBe(EVENTO_PRODUTOS)
    expect(enviados[0].data).toEqual({
      requestId: 'req-1',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })
  })

  it('publica preços no evento certo', async () => {
    const { queue, enviados } = clienteFalso()

    await queue.enfileirarPrecos({
      requestId: 'req-2',
      callbackUrl: CALLBACK_URL,
      precos: PAYLOAD_PRECOS,
    })

    expect(enviados[0].name).toBe(EVENTO_PRECOS)
    expect(enviados[0].data).toMatchObject({
      requestId: 'req-2',
      precos: PAYLOAD_PRECOS,
    })
  })

  it('não transforma o payload — a validação é do workflow', async () => {
    const { queue, enviados } = clienteFalso()

    await queue.enfileirarProdutos({
      requestId: 'req-3',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    // Publicar entidade em vez do shape do fio faria um evento antigo ser
    // reprocessado com as regras do dia em que foi criado, não as de hoje.
    expect(enviados[0].data.artigos).toEqual(PAYLOAD_PRODUTOS)
  })

  it('lote vazio de ids devolve string vazia, não estoura', async () => {
    // O evento FOI publicado; id ausente é problema de observabilidade, e não
    // deve transformar um 202 em 500.
    const { queue } = clienteFalso([])

    await expect(
      queue.enfileirarProdutos({
        requestId: 'req-4',
        callbackUrl: CALLBACK_URL,
        artigos: PAYLOAD_PRODUTOS,
      })
    ).resolves.toEqual({ eventId: '' })
  })
})
