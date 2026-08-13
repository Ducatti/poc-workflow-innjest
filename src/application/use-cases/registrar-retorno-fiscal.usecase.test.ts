import { describe, expect, it } from 'vitest'
import { NotaFiscalInvalidaError } from '../../domain/errors/domain.errors.js'
import { createIntegrationQueueSpy, createLoggerSpy } from '../../test/fakes.js'
import {
  comNota,
  NOTA_AUTORIZADA,
  NOTA_REJEITADA,
} from '../../test/payloads.js'
import { RegistrarRetornoFiscalUseCase } from './registrar-retorno-fiscal.usecase.js'

function montar() {
  const queue = createIntegrationQueueSpy('evt-retorno')
  const usecase = new RegistrarRetornoFiscalUseCase(queue, createLoggerSpy())

  return { queue, usecase }
}

describe('RegistrarRetornoFiscalUseCase', () => {
  it('publica o sinal correlacionado pela venda', async () => {
    const { queue, usecase } = montar()

    const saida = await usecase.execute({ nota: NOTA_AUTORIZADA })

    expect(saida).toEqual({
      vendaId: 'VENDA-2026-0001',
      status: 'AUTORIZADA',
      eventId: 'evt-retorno',
    })
    expect(queue.retornosFiscais).toEqual([
      { vendaId: 'VENDA-2026-0001', nota: NOTA_AUTORIZADA },
    ])
  })

  it('publica a rejeição também — a run precisa acordar dos dois jeitos', async () => {
    const { queue, usecase } = montar()

    const saida = await usecase.execute({ nota: NOTA_REJEITADA })

    expect(saida.status).toBe('REJEITADA')
    expect(queue.retornosFiscais).toHaveLength(1)
  })

  it('valida antes de publicar: retorno malformado não vira sinal', async () => {
    // Se passasse direto, a run acordaria e falharia no `aguardar-nota-fiscal`
    // — barulho longe de quem tem a informação para consertar.
    const { queue, usecase } = montar()

    await expect(
      usecase.execute({ nota: comNota({ ChaveAcesso: null }) })
    ).rejects.toBeInstanceOf(NotaFiscalInvalidaError)

    expect(queue.retornosFiscais).toEqual([])
  })

  it('publica o payload bruto, não a entidade', async () => {
    // O evento carrega o que o autorizador mandou; a factory roda de novo no
    // passo que espera, porque o evento pode ter sido republicado à mão.
    const { queue, usecase } = montar()

    await usecase.execute({ nota: comNota({ Xml: '<nfeProc/>' }) })

    expect(queue.retornosFiscais[0].nota).toMatchObject({ Xml: '<nfeProc/>' })
  })
})
