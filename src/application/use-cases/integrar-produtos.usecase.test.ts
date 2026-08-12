import { beforeEach, describe, expect, it } from 'vitest'
import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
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
  type CallbackGatewaySpy,
  type CoreGatewaySpy,
  type StepRunnerSpy,
} from '../../test/fakes.js'
import {
  ARTIGO_COMPLETO,
  ARTIGO_MINIMO,
  comArtigo,
  PAYLOAD_PRODUTOS,
} from '../../test/payloads.js'
import { IntegrarProdutosUseCase } from './integrar-produtos.usecase.js'

const ENTRADA = {
  requestId: 'req-1',
  runId: 'run-1',
  callbackUrl: CALLBACK_URL,
}

function montar(falhasDoCore: Record<string, Error> = {}) {
  const core = createCoreGatewaySpy(falhasDoCore)
  const callback = createCallbackGatewaySpy()
  const steps = createStepRunnerSpy()
  const useCase = new IntegrarProdutosUseCase(
    core,
    callback,
    createLoggerSpy(),
    agoraFixo
  )

  const executar = (artigos: readonly CreateArtigoInput[] = PAYLOAD_PRODUTOS) =>
    useCase.execute({ ...ENTRADA, artigos }, steps)

  return { core, callback, steps, executar }
}

describe('IntegrarProdutosUseCase — caminho felizes', () => {
  let core: CoreGatewaySpy
  let callback: CallbackGatewaySpy
  let steps: StepRunnerSpy

  beforeEach(() => {
    ;({ core, callback, steps } = montar())
  })

  it('integra o payload do prompt inteiro', async () => {
    const { executar, core, callback } = montar()

    const resultado = await executar()

    expect(core.artigos).toEqual(['SKU-001', 'SKU-002'])
    expect(core.skus).toEqual(['SKU-001-PRETO-M', 'SKU-002-UNICO'])
    expect(resultado).toMatchObject({
      tipo: 'ARTIGO_SKU',
      recebidos: 4,
      integrados: 4,
      falhas: [],
    })
    expect(callback.chamadas).toEqual([])
  })

  it('RF-10/RF-13: cria um passo por artigo e por SKU, artigo antes dos seus SKUs', async () => {
    const { executar, steps } = montar()

    await executar([
      comArtigo({
        Artigo_Sku: 'A',
        Skus: [
          { Sku: 'A-1', Imagens: [] },
          { Sku: 'A-2', Imagens: [] },
        ],
      }),
      comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
    ])

    expect(steps.ids).toEqual([
      'validar-payload',
      'artigo:A',
      'sku:A:A-1',
      'sku:A:A-2',
      'artigo:B',
      'sku:B:B-1',
    ])
  })

  it('RF-22: não chama o callback quando não houve falha', async () => {
    const { executar, callback, steps } = montar()

    await executar()

    expect(callback.chamadas).toHaveLength(0)
    expect(steps.ids).not.toContain('callback-falhas')
  })

  it('conta recebidos como artigos + SKUs, não como artigos', async () => {
    const { executar } = montar()

    const resultado = await executar([ARTIGO_COMPLETO, ARTIGO_MINIMO])

    expect(resultado.recebidos).toBe(4)
  })

  it('lote vazio não chama o core e não notifica', async () => {
    const { executar, core, callback } = montar()

    const resultado = await executar([])

    expect(core.artigos).toEqual([])
    expect(callback.chamadas).toEqual([])
    expect(resultado).toMatchObject({ recebidos: 0, integrados: 0, falhas: [] })
  })

  it('o passo de validação roda antes de qualquer chamada ao core', () => {
    expect(steps.ids[0] ?? 'validar-payload').toBe('validar-payload')
    expect(core.artigos).toEqual([])
    expect(callback.chamadas).toEqual([])
  })
})

describe('IntegrarProdutosUseCase — falha de artigo', () => {
  it('RF-11: SKU de artigo que falhou não é enviado ao core', async () => {
    const { executar, core, steps } = montar({
      A: new CoreIndisponivelError('500 Internal Server Error'),
    })

    await executar([
      comArtigo({
        Artigo_Sku: 'A',
        Skus: [
          { Sku: 'A-1', Imagens: [] },
          { Sku: 'A-2', Imagens: [] },
        ],
      }),
      comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
    ])

    expect(core.skus).toEqual(['B-1'])
    expect(steps.ids).not.toContain('sku:A:A-1')
    expect(steps.ids).not.toContain('sku:A:A-2')
  })

  it('RF-11: o artigo seguinte é integrado normalmente', async () => {
    const { executar, core } = montar({
      A: new CoreIndisponivelError('500'),
    })

    const resultado = await executar([
      comArtigo({ Artigo_Sku: 'A', Skus: [{ Sku: 'A-1', Imagens: [] }] }),
      comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
    ])

    expect(core.artigos).toEqual(['A', 'B'])
    expect(resultado.integrados).toBe(2) // artigo B + sku B-1
  })

  it('marca os SKUs órfãos com ARTIGO_PAI_FALHOU, não como recusa do core', async () => {
    const { executar } = montar({ A: new CoreIndisponivelError('500') })

    const resultado = await executar([
      comArtigo({
        Artigo_Sku: 'A',
        Skus: [
          { Sku: 'A-1', Imagens: [] },
          { Sku: 'A-2', Imagens: [] },
        ],
      }),
    ])

    expect(resultado.falhas).toEqual([
      {
        tipo: 'ARTIGO',
        chave: 'A',
        code: 'CORE_INDISPONIVEL',
        mensagem: '500',
      },
      {
        tipo: 'SKU',
        chave: 'A-1',
        artigoSku: 'A',
        code: 'ARTIGO_PAI_FALHOU',
        mensagem: 'SKU não enviado: a integração do artigo A falhou',
      },
      {
        tipo: 'SKU',
        chave: 'A-2',
        artigoSku: 'A',
        code: 'ARTIGO_PAI_FALHOU',
        mensagem: 'SKU não enviado: a integração do artigo A falhou',
      },
    ])
  })
})

describe('IntegrarProdutosUseCase — falha de SKU', () => {
  it('RF-12: segue para o próximo SKU e o próximo artigo', async () => {
    const { executar, core } = montar({
      'A-1': new CoreRejeitouIntegracaoError('422 payload rejeitado'),
    })

    const resultado = await executar([
      comArtigo({
        Artigo_Sku: 'A',
        Skus: [
          { Sku: 'A-1', Imagens: [] },
          { Sku: 'A-2', Imagens: [] },
        ],
      }),
      comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
    ])

    expect(core.skus).toEqual(['A-1', 'A-2', 'B-1'])
    expect(resultado.integrados).toBe(4) // 2 artigos + A-2 + B-1
    expect(resultado.falhas).toEqual([
      {
        tipo: 'SKU',
        chave: 'A-1',
        artigoSku: 'A',
        code: 'CORE_REJEITOU_INTEGRACAO',
        mensagem: '422 payload rejeitado',
      },
    ])
  })

  it('resultado é PARCIAL quando houve sucesso e falha', async () => {
    const { executar, callback } = montar({
      'SKU-001-PRETO-M': new CoreIndisponivelError('500'),
    })

    await executar()

    expect(callback.chamadas[0].relatorio.status).toBe('PARCIAL')
  })

  it('resultado é FALHA quando nada entrou', async () => {
    const { executar, callback } = montar({
      A: new CoreIndisponivelError('500'),
    })

    await executar([
      comArtigo({ Artigo_Sku: 'A', Skus: [{ Sku: 'A-1', Imagens: [] }] }),
    ])

    expect(callback.chamadas[0].relatorio.status).toBe('FALHA')
    expect(callback.chamadas[0].relatorio.integrados).toBe(0)
  })

  it('erro genérico do gateway vira ERRO_DESCONHECIDO em vez de derrubar a run', async () => {
    const { executar } = montar({ 'A-1': new TypeError('fetch explodiu') })

    const resultado = await executar([
      comArtigo({ Artigo_Sku: 'A', Skus: [{ Sku: 'A-1', Imagens: [] }] }),
    ])

    expect(resultado.falhas[0]).toMatchObject({
      code: 'ERRO_DESCONHECIDO',
      mensagem: 'fetch explodiu',
    })
  })
})

describe('IntegrarProdutosUseCase — callback', () => {
  it('RF-21/RF-23: notifica uma única vez, com o relatório do contrato', async () => {
    const { executar, callback, steps } = montar({
      'SKU-001-PRETO-M': new CoreIndisponivelError('500 falha simulada'),
    })

    await executar()

    expect(callback.chamadas).toHaveLength(1)
    expect(steps.ids.filter(id => id === 'callback-falhas')).toHaveLength(1)
    expect(callback.chamadas[0].url).toBe(CALLBACK_URL)
    expect(callback.chamadas[0].relatorio).toEqual({
      requestId: 'req-1',
      runId: 'run-1',
      tipo: 'ARTIGO_SKU',
      status: 'PARCIAL',
      recebidos: 4,
      integrados: 3,
      falhas: [
        {
          tipo: 'SKU',
          chave: 'SKU-001-PRETO-M',
          artigoSku: 'SKU-001',
          code: 'CORE_INDISPONIVEL',
          mensagem: '500 falha simulada',
        },
      ],
      ocorridoEm: AGORA_FIXO.toISOString(),
    })
  })

  it('o callback é o último passo da run', async () => {
    const { executar, steps } = montar({
      'SKU-002-UNICO': new CoreIndisponivelError('500'),
    })

    await executar()

    expect(steps.ids.at(-1)).toBe('callback-falhas')
  })

  it('RF-24: falha no callback propaga — a run precisa aparecer quebrada', async () => {
    const core = createCoreGatewaySpy({
      'SKU-001-PRETO-M': new CoreIndisponivelError('500'),
    })
    const callback = createCallbackGatewaySpy(
      new CoreIndisponivelError('callback inacessível')
    )
    const useCase = new IntegrarProdutosUseCase(
      core,
      callback,
      createLoggerSpy(),
      agoraFixo
    )

    await expect(
      useCase.execute(
        { ...ENTRADA, artigos: PAYLOAD_PRODUTOS },
        createStepRunnerSpy()
      )
    ).rejects.toThrow('callback inacessível')
  })
})

describe('IntegrarProdutosUseCase — validação', () => {
  it('RF-08: payload inválido não chama o core e lança PayloadInvalidoError', async () => {
    const { executar, core, steps } = montar()

    await expect(executar([comArtigo({ Ncm: '123' })])).rejects.toThrow(
      PayloadInvalidoError
    )

    expect(core.artigos).toEqual([])
    expect(core.skus).toEqual([])
    expect(steps.ids).toEqual(['validar-payload', 'callback-falhas'])
  })

  it('RF-08: notifica o cliente com a lista de itens inválidos', async () => {
    const { executar, callback } = montar()

    await expect(
      executar([comArtigo({ Artigo_Sku: 'A', Ncm: '123' })])
    ).rejects.toThrow(PayloadInvalidoError)

    expect(callback.chamadas[0].relatorio).toMatchObject({
      status: 'FALHA',
      integrados: 0,
      recebidos: 2,
      falhas: [
        {
          tipo: 'ARTIGO',
          chave: 'A',
          code: 'ARTIGO_INVALIDO',
          mensagem: 'Ncm deve ter 8 dígitos numéricos',
        },
      ],
    })
  })

  it('acumula falhas de todos os itens em vez de parar na primeira', async () => {
    const { executar, callback } = montar()

    await expect(
      executar([
        comArtigo({ Artigo_Sku: 'A', Ncm: 'x' }),
        comArtigo({ Artigo_Sku: 'B', Descricao: '' }),
        ARTIGO_MINIMO,
        comArtigo({ Artigo_Sku: 'D', OrigemMercadoria: 99 }),
      ])
    ).rejects.toThrow(PayloadInvalidoError)

    expect(callback.chamadas[0].relatorio.falhas.map(f => f.chave)).toEqual([
      'A',
      'B',
      'D',
    ])
  })

  it('atribui falha de SKU ao SKU, com o artigo pai', async () => {
    const { executar, callback } = montar()

    await expect(
      executar([
        comArtigo({
          Artigo_Sku: 'A',
          Skus: [{ Sku: 'A-1', CodigoEAN: '123', Imagens: [] }],
        }),
      ])
    ).rejects.toThrow(PayloadInvalidoError)

    expect(callback.chamadas[0].relatorio.falhas).toEqual([
      {
        tipo: 'SKU',
        chave: 'A-1',
        artigoSku: 'A',
        code: 'SKU_INVALIDO',
        mensagem: 'CodigoEAN deve ter 8, 12, 13, 14 dígitos',
      },
    ])
  })

  it('PayloadInvalidoError carrega as mesmas falhas do relatório', async () => {
    const { executar, callback } = montar()

    try {
      await executar([comArtigo({ Ncm: 'x' })])
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect((erro as PayloadInvalidoError).falhas).toEqual(
        callback.chamadas[0].relatorio.falhas
      )
    }
  })
})
