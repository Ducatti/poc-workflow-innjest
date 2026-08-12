import { describe, expect, it } from 'vitest'
import {
  CALLBACK_URL,
  createIntegrationQueueSpy,
  createLoggerSpy,
} from '../../test/fakes.js'
import { comArtigo, PAYLOAD_PRODUTOS } from '../../test/payloads.js'
import { EnfileirarIntegracaoProdutosUseCase } from './enfileirar-integracao-produtos.usecase.js'

function montar(eventId = 'evt-1', novoId = () => 'uuid-gerado') {
  const queue = createIntegrationQueueSpy(eventId)
  const useCase = new EnfileirarIntegracaoProdutosUseCase(
    queue,
    createLoggerSpy(),
    novoId
  )

  return { queue, useCase }
}

describe('EnfileirarIntegracaoProdutosUseCase', () => {
  it('publica o payload sem transformação e devolve o eventId', async () => {
    const { queue, useCase } = montar('evt-99')

    const saida = await useCase.execute({
      requestId: 'req-1',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida).toEqual({
      requestId: 'req-1',
      eventId: 'evt-99',
      artigos: 2,
      skus: 2,
    })
    expect(queue.produtos).toEqual([
      {
        requestId: 'req-1',
        callbackUrl: CALLBACK_URL,
        artigos: PAYLOAD_PRODUTOS,
      },
    ])
  })

  it('RF-03: gera requestId quando o cliente não informa', async () => {
    const { queue, useCase } = montar('evt-1', () => 'uuid-novo')

    const saida = await useCase.execute({
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida.requestId).toBe('uuid-novo')
    expect(queue.produtos[0].requestId).toBe('uuid-novo')
  })

  it('RF-03: preserva o requestId informado', async () => {
    const { useCase } = montar()

    const saida = await useCase.execute({
      requestId: 'do-cliente',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida.requestId).toBe('do-cliente')
  })

  it('trata requestId em branco como ausente', async () => {
    const { useCase } = montar('evt-1', () => 'uuid-novo')

    const saida = await useCase.execute({
      requestId: '   ',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida.requestId).toBe('uuid-novo')
  })

  it('conta artigos e SKUs separadamente, para o cliente conferir o lote', async () => {
    const { useCase } = montar()

    const saida = await useCase.execute({
      callbackUrl: CALLBACK_URL,
      artigos: [
        comArtigo({
          Skus: [
            { Sku: 'A-1', Imagens: [] },
            { Sku: 'A-2', Imagens: [] },
            { Sku: 'A-3', Imagens: [] },
          ],
        }),
        comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
      ],
    })

    expect(saida).toMatchObject({ artigos: 2, skus: 4 })
  })

  it('usa crypto.randomUUID por padrão', async () => {
    const queue = createIntegrationQueueSpy()
    const useCase = new EnfileirarIntegracaoProdutosUseCase(
      queue,
      createLoggerSpy()
    )

    const saida = await useCase.execute({
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })

    expect(saida.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    )
  })
})
