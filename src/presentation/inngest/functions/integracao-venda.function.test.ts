import { InngestTestEngine } from '@inngest/test'
import { Inngest } from 'inngest'
import { describe, expect, it } from 'vitest'
import { IntegrarVendaUseCase } from '../../../application/use-cases/integrar-venda.usecase.js'
import {
  agoraFixo,
  CALLBACK_URL,
  createCallbackGatewaySpy,
  createEmissorFiscalGatewaySpy,
  createEstoqueRepositorySpy,
  createLoggerSpy,
  createVendaRepositorySpy,
} from '../../../test/fakes.js'
import {
  comVenda,
  VENDA_COMPLETA,
} from '../../../test/payloads.js'
import { EVENTO_VENDA } from '../events.js'
import {
  CONCORRENCIA,
  ID_FUNCAO_VENDA,
  integracaoVendaFunction,
  RETENTATIVAS,
} from './integracao-venda.function.js'

/**
 * Executa a função de verdade, com o motor de execução do Inngest em memória.
 *
 * Cobre o que o teste unitário do use case não alcança: se o `triggers` casa, se
 * o `StepRunner` liga o `step.run` e o `step.waitForEvent` reais, e se os ids
 * que chegam ao motor são os derivados de chave de negócio.
 *
 * **O que este nível NÃO cobre.** O engine não modela retentativa nem entrega de
 * evento: `step.waitForEvent` planeja o passo e interrompe a execução ali, como
 * faria o servidor ao suspender a run. Então "o retorno fiscal chegou e o
 * estoque baixou" é verificado onde o comportamento mora — em
 * [integrar-venda.usecase.test.ts](../../../application/use-cases/integrar-venda.usecase.test.ts)
 * — e de ponta a ponta no roteiro de
 * specs/002-integracao-venda/demo.md.
 */
function montar() {
  const vendas = createVendaRepositorySpy()
  const estoque = createEstoqueRepositorySpy()
  const emissor = createEmissorFiscalGatewaySpy()
  const callback = createCallbackGatewaySpy()
  const client = new Inngest({ id: 'teste-venda', isDev: true })

  const engine = new InngestTestEngine({
    function: integracaoVendaFunction({
      client,
      integrarVenda: new IntegrarVendaUseCase(
        vendas,
        estoque,
        emissor,
        callback,
        createLoggerSpy(),
        agoraFixo,
        '15m'
      ),
      logger: createLoggerSpy(),
    }),
  })

  const evento = (venda = VENDA_COMPLETA, requestId = venda.Venda_Id) => ({
    name: EVENTO_VENDA,
    data: {
      requestId,
      callbackUrl: CALLBACK_URL,
      vendaId: venda.Venda_Id,
      venda,
    },
  })

  return { vendas, estoque, emissor, callback, engine, evento }
}


describe('função integracao-venda — configuração', () => {
  it('tem id estável, que é o que liga as runs ao histórico', () => {
    expect(ID_FUNCAO_VENDA).toBe('integracao-venda')
  })

  it('3 retentativas por passo, ou 4 tentativas', () => {
    expect(RETENTATIVAS).toBe(3)
  })

  it('a concorrência é mais alta que a de produtos — a espera não ocupa nada', () => {
    expect(CONCORRENCIA).toBeGreaterThanOrEqual(20)
  })
})

describe('função integracao-venda — até a suspensão', () => {
  /**
   * `executeStep` até a espera, e não `execute`: sem o retorno fiscal a run
   * **não termina**, e é esse o comportamento sob teste. Um `execute` aqui
   * ficaria pendurado esperando um checkpoint terminal — o que, ironicamente, é
   * a prova de que a espera existe.
   */
  it('persiste e solicita a emissão antes de suspender na espera', async () => {
    const { engine, evento, vendas, emissor } = montar()

    const { ctx, step } = await engine.executeStep('aguardar-nota-fiscal', {
      events: [evento()],
    })

    // A venda existe no banco antes de virar documento fiscal: uma NFe no
    // mundo sem venda correspondente aqui é o pior estado possível.
    expect(vendas.salvas.map(v => v.vendaId)).toEqual(['VENDA-2026-0001'])
    expect(emissor.solicitacoes).toEqual(['VENDA-2026-0001'])
    expect(ctx.step.run.mock.calls.map(([id]) => id)).toEqual([
      'validar-venda',
      'persistir-venda',
      'solicitar-nota-fiscal',
    ])
    // O passo não é executável: o motor o planeja e suspende a run ali.
    expect(step.op).toBe('WaitForEvent')
    expect(step.displayName).toBe('aguardar-nota-fiscal')
  })

  it('a espera é registrada no motor com o match e o prazo certos', async () => {
    const { engine, evento } = montar()

    const { ctx } = await engine.executeStep('aguardar-nota-fiscal', {
      events: [evento()],
    })

    // `match: data.vendaId` é o que faz o retorno de uma venda acordar a run
    // dela, e não a de outra.
    expect(ctx.step.waitForEvent.mock.calls).toEqual([
      [
        'aguardar-nota-fiscal',
        {
          event: 'venda/nota.retornada',
          match: 'data.vendaId',
          timeout: '15m',
        },
      ],
    ])
  })

  it('nada de nota nem de estoque acontece enquanto o veredito não volta', async () => {
    const { engine, evento, estoque, vendas } = montar()

    await engine.executeStep('aguardar-nota-fiscal', { events: [evento()] })

    expect(estoque.baixas).toEqual([])
    expect(vendas.notas).toEqual([])
  })

  it('cada passo concluído é memoizado à parte, para o replay reaproveitar', async () => {
    const { engine, evento } = montar()

    const { state } = await engine.executeStep('aguardar-nota-fiscal', {
      events: [evento()],
    })

    expect(Object.keys(state)).toHaveLength(3)
    await Promise.all(
      Object.values(state).map(entrada => expect(entrada).resolves.toBeDefined())
    )
  })

  it('executeStep isola a validação, antes de tocar em banco ou emissor', async () => {
    const { engine, evento, vendas, emissor } = montar()

    const { step } = await engine.executeStep('validar-venda', {
      events: [evento()],
    })

    expect(step.displayName).toBe('validar-venda')
    expect(vendas.salvas).toEqual([])
    expect(emissor.solicitacoes).toEqual([])
  })
})

describe('função integracao-venda — falhas', () => {
  it('venda inválida falha sem persistir nem emitir', async () => {
    const { engine, evento, vendas, emissor, callback } = montar()

    const { error } = await engine.execute({
      events: [evento(comVenda({ Loja_Id: '' }))],
    })

    expect(vendas.salvas).toEqual([])
    expect(emissor.solicitacoes).toEqual([])
    // Que o erro vira `NonRetriableError` está coberto em error-mapper.test.ts —
    // o engine serializa a classe fora, então aqui se verifica o código.
    expect((error as Error | undefined)?.message).toContain('VENDA_INVALIDA')
    expect(callback.chamadas).toHaveLength(1)
    expect(callback.chamadas[0].relatorio).toMatchObject({
      tipo: 'VENDA',
      status: 'FALHA',
      integrados: 0,
      falhas: [
        {
          tipo: 'VENDA',
          chave: 'VENDA-2026-0001',
          code: 'VENDA_INVALIDA',
          mensagem: 'Loja_Id é obrigatório',
        },
      ],
    })
  })

  it('o relatório carrega o runId da execução, para achar o trace na UI', async () => {
    const { engine, evento, callback } = montar()

    await engine.execute({ events: [evento(comVenda({ Loja_Id: '' }))] })

    expect(callback.chamadas[0].relatorio.runId).toMatch(/^[0-9A-Z]{26}$/)
  })
})

/**
 * A retomada depois do retorno fiscal **não** é testável neste nível, e a razão
 * é uma limitação do `@inngest/test`, não do desenho:
 *
 * ao memoizar um passo, o engine guarda o resultado como *promise* e, no caminho
 * do `WaitForEvent`, valida o evento antes de resolvê-la
 * (`validateEvents([result.data], …)` em `execution/engine.js`). Como
 * `result.data` ainda é a promise, `event.name` sai `undefined` e a validação
 * rejeita com `EventValidationError: Event not found in triggers: undefined` —
 * qualquer que seja o dublê.
 *
 * Então "o veredito chegou, a nota foi registrada e o estoque baixou" é
 * verificado onde o comportamento mora:
 *
 * - a orquestração, em
 *   [integrar-venda.usecase.test.ts](../../../application/use-cases/integrar-venda.usecase.test.ts)
 *   — inclusive rejeição e prazo esgotado;
 * - a tradução do sinal em `data`, em [step-runner.test.ts](../step-runner.test.ts);
 * - o ciclo completo com o autorizador de verdade, em
 *   specs/002-integracao-venda/demo.md (CA-24).
 */
