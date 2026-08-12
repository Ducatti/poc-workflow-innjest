import { describe, expect, it } from 'vitest'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'
import {
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
  PayloadInvalidoError,
} from '../../domain/errors/domain.errors.js'
import {
  agoraFixo,
  AGORA_FIXO,
  CALLBACK_URL,
  createCallbackGatewaySpy,
  createCoreGatewaySpy,
  createLoggerSpy,
  createStepRunnerSpy,
} from '../../test/fakes.js'
import { comPreco, PAYLOAD_PRECOS } from '../../test/payloads.js'
import { IntegrarPrecosUseCase } from './integrar-precos.usecase.js'

const ENTRADA = {
  requestId: 'req-1',
  runId: 'run-1',
  callbackUrl: CALLBACK_URL,
}

function montar(falhasDoCore: Record<string, Error> = {}) {
  const core = createCoreGatewaySpy(falhasDoCore)
  const callback = createCallbackGatewaySpy()
  const steps = createStepRunnerSpy()
  const useCase = new IntegrarPrecosUseCase(
    core,
    callback,
    createLoggerSpy(),
    agoraFixo
  )

  const executar = (precos: readonly CreatePrecoInput[] = PAYLOAD_PRECOS) =>
    useCase.execute({ ...ENTRADA, precos }, steps)

  return { core, callback, steps, executar }
}

describe('IntegrarPrecosUseCase — caminho felizes', () => {
  it('integra o payload de preço do prompt', async () => {
    const { executar, core, callback } = montar()

    const resultado = await executar()

    expect(core.precos).toEqual(['1:SKU-001:_'])
    expect(resultado).toMatchObject({
      tipo: 'PRECO',
      recebidos: 1,
      integrados: 1,
      falhas: [],
    })
    expect(callback.chamadas).toEqual([])
  })

  it('RF-15: um passo por registro, com a chave composta no id', async () => {
    const { executar, steps } = montar()

    await executar([
      PAYLOAD_PRECOS[0],
      comPreco({ Sku: 'SKU-001-PRETO-M' }),
      comPreco({ PoliticaPreco_Codigo: 2, Artigo_Sku: 'SKU-002' }),
    ])

    expect(steps.ids).toEqual([
      'validar-payload',
      'preco:1:SKU-001:_',
      'preco:1:SKU-001:SKU-001-PRETO-M',
      'preco:2:SKU-002:_',
    ])
  })

  it('lote vazio não chama o core', async () => {
    const { executar, core } = montar()

    const resultado = await executar([])

    expect(core.precos).toEqual([])
    expect(resultado.recebidos).toBe(0)
  })
})

describe('IntegrarPrecosUseCase — falhas', () => {
  it('RF-16: registro que falha não interrompe os seguintes', async () => {
    const { executar, core } = montar({
      '1:SKU-001:_': new CoreIndisponivelError('500 falha simulada'),
    })

    const resultado = await executar([
      PAYLOAD_PRECOS[0],
      comPreco({ Artigo_Sku: 'SKU-002' }),
    ])

    expect(core.precos).toEqual(['1:SKU-001:_', '1:SKU-002:_'])
    expect(resultado).toMatchObject({ recebidos: 2, integrados: 1 })
    expect(resultado.falhas).toEqual([
      {
        tipo: 'PRECO',
        chave: '1:SKU-001:_',
        code: 'CORE_INDISPONIVEL',
        mensagem: '500 falha simulada',
      },
    ])
  })

  it('4xx do core vira falha não-retentável no relatório', async () => {
    const { executar } = montar({
      '1:SKU-001:_': new CoreRejeitouIntegracaoError('422 rejeitado'),
    })

    const resultado = await executar()

    expect(resultado.falhas[0].code).toBe('CORE_REJEITOU_INTEGRACAO')
  })

  it('RF-21: notifica uma única vez com o relatório do contrato', async () => {
    const { executar, callback, steps } = montar({
      '1:SKU-001:_': new CoreIndisponivelError('500'),
    })

    await executar()

    expect(callback.chamadas).toHaveLength(1)
    expect(callback.chamadas[0].relatorio).toEqual({
      requestId: 'req-1',
      runId: 'run-1',
      tipo: 'PRECO',
      status: 'FALHA',
      recebidos: 1,
      integrados: 0,
      falhas: [
        {
          tipo: 'PRECO',
          chave: '1:SKU-001:_',
          code: 'CORE_INDISPONIVEL',
          mensagem: '500',
        },
      ],
      ocorridoEm: AGORA_FIXO.toISOString(),
    })
    expect(steps.ids.at(-1)).toBe('callback-falhas')
  })

  it('erro genérico vira ERRO_DESCONHECIDO', async () => {
    const { executar } = montar({
      '1:SKU-001:_': new TypeError('fetch explodiu'),
    })

    const resultado = await executar()

    expect(resultado.falhas[0]).toMatchObject({
      code: 'ERRO_DESCONHECIDO',
      mensagem: 'fetch explodiu',
    })
  })
})

describe('IntegrarPrecosUseCase — validação', () => {
  it('RF-08: payload inválido não chama o core e notifica', async () => {
    const { executar, core, callback, steps } = montar()

    await expect(executar([comPreco({ PrecoVista: 0 })])).rejects.toThrow(
      PayloadInvalidoError
    )

    expect(core.precos).toEqual([])
    expect(steps.ids).toEqual(['validar-payload', 'callback-falhas'])
    expect(callback.chamadas[0].relatorio.falhas).toEqual([
      {
        tipo: 'PRECO',
        chave: '1:SKU-001:_',
        code: 'PRECO_INVALIDO',
        mensagem: 'PrecoVista deve ser maior que zero',
      },
    ])
  })

  it('acumula falhas de todos os registros', async () => {
    const { executar, callback } = montar()

    await expect(
      executar([
        comPreco({ Artigo_Sku: 'A', PrecoVista: 0 }),
        comPreco({ Artigo_Sku: 'B' }),
        comPreco({ Artigo_Sku: 'C', Vigencia: 'ontem' }),
      ])
    ).rejects.toThrow(PayloadInvalidoError)

    expect(callback.chamadas[0].relatorio.falhas.map(f => f.chave)).toEqual([
      '1:A:_',
      '1:C:_',
    ])
  })
})
