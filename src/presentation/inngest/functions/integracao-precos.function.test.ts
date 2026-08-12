import { InngestTestEngine } from '@inngest/test'
import { Inngest } from 'inngest'
import { describe, expect, it } from 'vitest'
import { IntegrarPrecosUseCase } from '../../../application/use-cases/integrar-precos.usecase.js'
import {
  agoraFixo,
  CALLBACK_URL,
  createCallbackGatewaySpy,
  createCoreGatewaySpy,
  createLoggerSpy,
} from '../../../test/fakes.js'
import { comPreco, PAYLOAD_PRECOS } from '../../../test/payloads.js'
import { EVENTO_PRECOS } from '../events.js'
import {
  ID_FUNCAO_PRECOS,
  integracaoPrecosFunction,
} from './integracao-precos.function.js'

/** Ver a nota sobre o alcance do engine em integracao-produtos.function.test.ts. */
function montar() {
  const core = createCoreGatewaySpy()
  const callback = createCallbackGatewaySpy()

  const engine = new InngestTestEngine({
    function: integracaoPrecosFunction({
      client: new Inngest({ id: 'teste-precos', isDev: true }),
      integrarPrecos: new IntegrarPrecosUseCase(
        core,
        callback,
        createLoggerSpy(),
        agoraFixo
      ),
      logger: createLoggerSpy(),
    }),
  })

  const evento = (precos = PAYLOAD_PRECOS, requestId = 'req-1') => ({
    name: EVENTO_PRECOS,
    data: { requestId, callbackUrl: CALLBACK_URL, precos },
  })

  return { core, callback, engine, evento }
}

describe('função integracao-precos', () => {
  it('tem id estável', () => {
    expect(ID_FUNCAO_PRECOS).toBe('integracao-precos')
  })

  it('CA-12: integra o payload de preço do prompt', async () => {
    const { engine, evento, core, callback } = montar()

    const { result, error } = await engine.execute({ events: [evento()] })

    expect(error).toBeUndefined()
    expect(result).toEqual({
      requestId: 'req-1',
      recebidos: 1,
      integrados: 1,
      falhas: 0,
    })
    expect(core.precos).toEqual(['1:SKU-001:_'])
    expect(callback.chamadas).toEqual([])
  })

  it('RF-15: um passo por registro, com a chave composta no id', async () => {
    const { engine, evento } = montar()

    const { ctx } = await engine.execute({
      events: [
        evento([
          PAYLOAD_PRECOS[0],
          comPreco({ Sku: 'SKU-001-PRETO-M' }),
          comPreco({ PoliticaPreco_Codigo: 2, Artigo_Sku: 'SKU-002' }),
        ]),
      ],
    })

    expect(ctx.step.run.mock.calls.map(([id]) => id)).toEqual([
      'validar-payload',
      'preco:1:SKU-001:_',
      'preco:1:SKU-001:SKU-001-PRETO-M',
      'preco:2:SKU-002:_',
    ])
  })

  it('payload inválido falha sem chamar o core e notifica o cliente', async () => {
    const { engine, evento, core, callback } = montar()

    const { error } = await engine.execute({
      events: [evento([comPreco({ PrecoVista: 0 })])],
    })

    expect(core.precos).toEqual([])
    expect((error as Error | undefined)?.message).toContain('PAYLOAD_INVALIDO')
    expect(callback.chamadas[0].relatorio).toMatchObject({
      tipo: 'PRECO',
      status: 'FALHA',
      falhas: [
        {
          tipo: 'PRECO',
          chave: '1:SKU-001:_',
          code: 'PRECO_INVALIDO',
          mensagem: 'PrecoVista deve ser maior que zero',
        },
      ],
    })
  })
})
