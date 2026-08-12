import { describe, expect, it } from 'vitest'
import {
  CALLBACK_URL,
  createIntegrationQueueSpy,
  createLoggerSpy,
} from '../../test/fakes.js'
import { PAYLOAD_PRECOS } from '../../test/payloads.js'
import { EnfileirarIntegracaoPrecosUseCase } from './enfileirar-integracao-precos.usecase.js'

function montar(novoId = () => 'uuid-gerado') {
  const queue = createIntegrationQueueSpy('evt-preco')
  const useCase = new EnfileirarIntegracaoPrecosUseCase(
    queue,
    createLoggerSpy(),
    novoId
  )

  return { queue, useCase }
}

describe('EnfileirarIntegracaoPrecosUseCase', () => {
  it('publica o payload e devolve a contagem', async () => {
    const { queue, useCase } = montar()

    const saida = await useCase.execute({
      requestId: 'req-1',
      callbackUrl: CALLBACK_URL,
      precos: PAYLOAD_PRECOS,
    })

    expect(saida).toEqual({
      requestId: 'req-1',
      eventId: 'evt-preco',
      precos: 1,
    })
    expect(queue.precos).toEqual([
      { requestId: 'req-1', callbackUrl: CALLBACK_URL, precos: PAYLOAD_PRECOS },
    ])
  })

  it('RF-03: gera requestId quando ausente', async () => {
    const { useCase } = montar(() => 'uuid-novo')

    const saida = await useCase.execute({
      callbackUrl: CALLBACK_URL,
      precos: PAYLOAD_PRECOS,
    })

    expect(saida.requestId).toBe('uuid-novo')
  })

  it('usa crypto.randomUUID por padrão', async () => {
    const useCase = new EnfileirarIntegracaoPrecosUseCase(
      createIntegrationQueueSpy(),
      createLoggerSpy()
    )

    const saida = await useCase.execute({
      callbackUrl: CALLBACK_URL,
      precos: PAYLOAD_PRECOS,
    })

    expect(saida.requestId).toMatch(/^[0-9a-f]{8}-/)
  })
})
