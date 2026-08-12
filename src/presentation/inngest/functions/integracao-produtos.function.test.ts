import { InngestTestEngine } from '@inngest/test'
import { Inngest } from 'inngest'
import { describe, expect, it } from 'vitest'
import { IntegrarProdutosUseCase } from '../../../application/use-cases/integrar-produtos.usecase.js'
import { CoreIndisponivelError } from '../../../domain/errors/domain.errors.js'
import {
  agoraFixo,
  CALLBACK_URL,
  createCallbackGatewaySpy,
  createCoreGatewaySpy,
  createLoggerSpy,
} from '../../../test/fakes.js'
import { comArtigo, PAYLOAD_PRODUTOS } from '../../../test/payloads.js'
import { EVENTO_PRODUTOS } from '../events.js'
import {
  CONCORRENCIA,
  ID_FUNCAO_PRODUTOS,
  integracaoProdutosFunction,
  RETENTATIVAS,
} from './integracao-produtos.function.js'

/**
 * Executa a função de verdade, com o motor de execução do Inngest em memória.
 *
 * Cobre o que o teste unitário do use case não alcança: se o `triggers` casa, se o
 * `StepRunner` liga o `step.run` real, se os ids que chegam ao motor são os
 * derivados de chave de negócio, e se cada passo é memoizado à parte.
 *
 * **O que este nível NÃO cobre, e por quê.** Retentativa é responsabilidade do
 * servidor do Inngest, não do SDK: no engine, um passo que rejeita encerra a run
 * ali mesmo (`// Any error halts execution until retries are modelled`, no código
 * do `@inngest/test`). Então "passo falhou depois de todas as tentativas, o laço
 * segue e o callback sai" é verificado onde o comportamento de fato mora:
 *
 * - a orquestração, em [integrar-produtos.usecase.test.ts](../../../application/use-cases/integrar-produtos.usecase.test.ts)
 * - a recuperação do código do erro serializado, em [step-runner.test.ts](../step-runner.test.ts)
 * - o roteiro de ponta a ponta com retry real, em
 *   specs/001-integracao-produtos-precos/demo.md (CA-04)
 *
 * Outra particularidade: ids de passo chegam **hasheados** em `state` e em
 * `step.id`. O id legível está em `ctx.step.run.mock.calls` e em `displayName`.
 */
function montar(falhasDoCore: Record<string, Error> = {}) {
  const core = createCoreGatewaySpy(falhasDoCore)
  const callback = createCallbackGatewaySpy()
  const client = new Inngest({ id: 'teste-produtos', isDev: true })

  const engine = new InngestTestEngine({
    function: integracaoProdutosFunction({
      client,
      integrarProdutos: new IntegrarProdutosUseCase(
        core,
        callback,
        createLoggerSpy(),
        agoraFixo
      ),
      logger: createLoggerSpy(),
    }),
  })

  const evento = (artigos = PAYLOAD_PRODUTOS, requestId = 'req-1') => ({
    name: EVENTO_PRODUTOS,
    data: { requestId, callbackUrl: CALLBACK_URL, artigos },
  })

  return { core, callback, engine, evento }
}

describe('função integracao-produtos — configuração', () => {
  it('tem id estável, que é o que liga as runs ao histórico', () => {
    expect(ID_FUNCAO_PRODUTOS).toBe('integracao-produtos')
  })

  it('RF-20: 3 retentativas por passo, ou 4 tentativas', () => {
    expect(RETENTATIVAS).toBe(3)
  })

  it('limita a concorrência para não afogar o core', () => {
    expect(CONCORRENCIA).toBeGreaterThan(0)
  })
})

describe('função integracao-produtos — execução', () => {
  it('CA-01: integra o payload do prompt e resume o resultado', async () => {
    const { engine, evento, core, callback } = montar()

    const { result, error } = await engine.execute({ events: [evento()] })

    expect(error).toBeUndefined()
    expect(result).toEqual({
      requestId: 'req-1',
      recebidos: 4,
      integrados: 4,
      falhas: 0,
    })
    expect(core.artigos).toEqual(['SKU-001', 'SKU-002'])
    expect(core.skus).toEqual(['SKU-001-PRETO-M', 'SKU-002-UNICO'])
    expect(callback.chamadas).toEqual([])
  })

  it('RF-13: cria os passos com os ids derivados de chave de negócio', async () => {
    const { engine, evento } = montar()

    const { ctx } = await engine.execute({ events: [evento()] })

    expect(ctx.step.run.mock.calls.map(([id]) => id)).toEqual([
      'validar-payload',
      'artigo:SKU-001',
      'sku:SKU-001:SKU-001-PRETO-M',
      'artigo:SKU-002',
      'sku:SKU-002:SKU-002-UNICO',
    ])
  })

  it('RF-10: o artigo vai antes dos seus SKUs, artigo por artigo', async () => {
    const { engine, evento } = montar()

    const { ctx } = await engine.execute({
      events: [
        evento([
          comArtigo({
            Artigo_Sku: 'A',
            Skus: [
              { Sku: 'A-1', Imagens: [] },
              { Sku: 'A-2', Imagens: [] },
            ],
          }),
          comArtigo({ Artigo_Sku: 'B', Skus: [{ Sku: 'B-1', Imagens: [] }] }),
        ]),
      ],
    })

    expect(ctx.step.run.mock.calls.map(([id]) => id)).toEqual([
      'validar-payload',
      'artigo:A',
      'sku:A:A-1',
      'sku:A:A-2',
      'artigo:B',
      'sku:B:B-1',
    ])
  })

  it('RF-14: cada passo é memoizado individualmente no estado da run', async () => {
    const { engine, evento } = montar()

    const { state } = await engine.execute({ events: [evento()] })

    // Um registro por passo é o que permite o replay reaproveitar o que já deu
    // certo em vez de reintegrar o lote inteiro.
    expect(Object.keys(state)).toHaveLength(5)
    await Promise.all(
      Object.values(state).map(entrada => expect(entrada).resolves.toBeDefined())
    )
  })

  it('CA-10: run sem falha não chama o callback', async () => {
    const { engine, evento, callback } = montar()

    const { ctx } = await engine.execute({ events: [evento()] })

    expect(callback.chamadas).toEqual([])
    expect(ctx.step.run.mock.calls.map(([id]) => id)).not.toContain(
      'callback-falhas'
    )
  })

  it('executeStep isola a validação, antes de qualquer chamada ao core', async () => {
    const { engine, evento, core } = montar()

    const { step } = await engine.executeStep('validar-payload', {
      events: [evento()],
    })

    expect(step.displayName).toBe('validar-payload')
    expect(core.artigos).toEqual([])
  })
})

describe('função integracao-produtos — falhas', () => {
  it('CA-03: payload inválido falha sem chamar o core', async () => {
    const { engine, evento, core, callback } = montar()

    const { error } = await engine.execute({
      events: [evento([comArtigo({ Ncm: '123' })])],
    })

    expect(core.artigos).toEqual([])
    expect(core.skus).toEqual([])
    // Que o erro é `NonRetriableError` está coberto em error-mapper.test.ts — o
    // engine serializa a classe fora, então aqui se verifica o código.
    expect((error as Error | undefined)?.message).toContain('PAYLOAD_INVALIDO')
    expect(callback.chamadas).toHaveLength(1)
    expect(callback.chamadas[0].relatorio).toMatchObject({
      requestId: 'req-1',
      tipo: 'ARTIGO_SKU',
      status: 'FALHA',
      integrados: 0,
      falhas: [
        {
          tipo: 'ARTIGO',
          chave: 'SKU-001',
          code: 'ARTIGO_INVALIDO',
          mensagem: 'Ncm deve ter 8 dígitos numéricos',
        },
      ],
    })
  })

  it('o relatório carrega o runId da execução, para achar o trace na UI', async () => {
    const { engine, evento, callback } = montar()

    await engine.execute({ events: [evento([comArtigo({ Ncm: '123' })])] })

    // Não se compara com `ctx.runId`: o engine faz uma execução por checkpoint e
    // cada uma recebe um runId novo, então o `ctx` devolvido é o da última. O que
    // importa aqui é que o campo veio do contexto e não está vazio.
    expect(callback.chamadas[0].relatorio.runId).toMatch(/^[0-9A-Z]{26}$/)
  })

  it('passo que rejeita interrompe a run — é o gancho da retentativa do servidor', async () => {
    const { engine, evento, core } = montar({
      'SKU-001': new CoreIndisponivelError('500 falha simulada'),
    })

    const { error, result } = await engine.execute({ events: [evento()] })

    // Nenhum passo posterior roda nesta requisição: o servidor vai reinvocar a
    // função, e o passo já concluído (`validar-payload`) volta memoizado.
    expect(result).toBeUndefined()
    expect((error as Error | undefined)?.message).toContain('CORE_INDISPONIVEL')
    expect(core.artigos).toEqual(['SKU-001'])
    expect(core.skus).toEqual([])
  })
})
