import { describe, expect, it } from 'vitest'
import {
  CALLBACK_URL,
  createIntegrationQueueSpy,
  createLoggerSpy,
} from '../../test/fakes.js'
import { comVenda, VENDA_COMPLETA } from '../../test/payloads.js'
import { EnfileirarVendaUseCase } from './enfileirar-venda.usecase.js'

function montar() {
  const queue = createIntegrationQueueSpy('evt-venda')
  const usecase = new EnfileirarVendaUseCase(queue, createLoggerSpy())

  return { queue, usecase }
}

describe('EnfileirarVendaUseCase', () => {
  it('publica a venda e devolve o resumo na hora', async () => {
    const { queue, usecase } = montar()

    const saida = await usecase.execute({
      callbackUrl: CALLBACK_URL,
      venda: VENDA_COMPLETA,
    })

    expect(saida).toEqual({
      requestId: 'VENDA-2026-0001',
      eventId: 'evt-venda',
      vendaId: 'VENDA-2026-0001',
      itens: 2,
    })
    expect(queue.vendas).toHaveLength(1)
  })

  it('o default do requestId é o Venda_Id, não um UUID', async () => {
    // É a diferença em relação à ingestão de produtos, e ela é deliberada: o
    // mesmo cupom reenviado por retry de rede do PDV emitiria dois documentos
    // fiscais e baixaria o estoque em dobro se cada envio virasse uma run nova.
    const { queue, usecase } = montar()

    await usecase.execute({ callbackUrl: CALLBACK_URL, venda: VENDA_COMPLETA })
    await usecase.execute({ callbackUrl: CALLBACK_URL, venda: VENDA_COMPLETA })

    expect(queue.vendas.map(v => v.requestId)).toEqual([
      'VENDA-2026-0001',
      'VENDA-2026-0001',
    ])
  })

  it('requestId explícito vence — é como se reprocessa de propósito', async () => {
    const { queue, usecase } = montar()

    const saida = await usecase.execute({
      requestId: 'reprocesso-1',
      callbackUrl: CALLBACK_URL,
      venda: VENDA_COMPLETA,
    })

    expect(saida.requestId).toBe('reprocesso-1')
    expect(queue.vendas[0].requestId).toBe('reprocesso-1')
  })

  it('publica o payload do PDV sem transformação — quem valida é o workflow', async () => {
    const { queue, usecase } = montar()

    await usecase.execute({ callbackUrl: CALLBACK_URL, venda: VENDA_COMPLETA })

    expect(queue.vendas[0].venda).toEqual(VENDA_COMPLETA)
    expect(queue.vendas[0].callbackUrl).toBe(CALLBACK_URL)
  })

  it('conta os itens do cupom sem validá-los', async () => {
    const { usecase } = montar()

    const saida = await usecase.execute({
      callbackUrl: CALLBACK_URL,
      venda: comVenda({ Itens: [] }),
    })

    // Ingestão não é validação de domínio: o 202 sai e o workflow recusa no
    // primeiro passo, com callback. O schema HTTP é quem barra antes.
    expect(saida.itens).toBe(0)
  })
})
