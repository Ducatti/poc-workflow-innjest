import { NonRetriableError } from 'inngest'
import { describe, expect, it, vi } from 'vitest'
import {
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
} from '../../domain/errors/domain.errors.js'
import { toStepRunner, type StepTools } from './step-runner.js'

/**
 * `step.run` que executa na hora. O `esgotado` simula o estado depois de todas as
 * retentativas: o passo rejeita com o erro **serializado**, que é a forma que o
 * SDK entrega numa requisição posterior — perdendo a instância original.
 *
 * `evento` é o que o `waitForEvent` devolve; `null` (o default) é o prazo
 * esgotado.
 */
function stepFalso({
  esgotado = false,
  evento = null,
}: {
  esgotado?: boolean
  evento?: { data: unknown } | null
} = {}): StepTools & {
  ids: string[]
  esperas: { id: string; opts: unknown }[]
} {
  const ids: string[] = []
  const esperas: { id: string; opts: unknown }[] = []

  return {
    ids,
    esperas,
    async run(id, fn) {
      ids.push(id)
      try {
        return await fn()
      } catch (erro) {
        if (!esgotado) throw erro
        // O que o motor devolve depois de esgotar: só name/message/stack.
        throw {
          name: (erro as Error).name,
          message: (erro as Error).message,
          stack: (erro as Error).stack,
        }
      }
    },
    async waitForEvent(id, opts) {
      ids.push(id)
      esperas.push({ id, opts })
      return evento
    },
  }
}

describe('toStepRunner — run', () => {
  it('encaminha o id e devolve o valor', async () => {
    const step = stepFalso()

    await expect(
      toStepRunner(step).run('validar-payload', async () => ({ ok: 1 }))
    ).resolves.toEqual({ ok: 1 })
    expect(step.ids).toEqual(['validar-payload'])
  })

  it('traduz erro de domínio dentro do passo, para o motor ver a política', async () => {
    const step = stepFalso()

    await expect(
      toStepRunner(step).run('x', async () => {
        throw new CoreRejeitouIntegracaoError('422 rejeitado')
      })
    ).rejects.toBeInstanceOf(NonRetriableError)
  })

  it('falha propaga — passo `run` aborta o fluxo', async () => {
    const step = stepFalso()

    await expect(
      toStepRunner(step).run('callback-falhas', async () => {
        throw new CoreIndisponivelError('503')
      })
    ).rejects.toThrow('CORE_INDISPONIVEL: 503')
  })
})

describe('toStepRunner — tryRun', () => {
  it('devolve ok com o valor no caminho felizes', async () => {
    const step = stepFalso()

    await expect(
      toStepRunner(step).tryRun('artigo:SKU-001', async () => 'feito')
    ).resolves.toEqual({ ok: true, value: 'feito' })
    expect(step.ids).toEqual(['artigo:SKU-001'])
  })

  it('devolve falha estruturada em vez de lançar, para o laço seguir', async () => {
    const step = stepFalso({ esgotado: true })

    await expect(
      toStepRunner(step).tryRun('sku:A:B', async () => {
        throw new CoreIndisponivelError('500 falha simulada')
      })
    ).resolves.toEqual({
      ok: false,
      failure: { code: 'CORE_INDISPONIVEL', mensagem: '500 falha simulada' },
    })
  })

  it('ADR-003: recupera o code mesmo com o erro já serializado', async () => {
    // Este é o teste que justifica o codec: sem ele, o relatório de callback
    // reportaria toda falha como ERRO_DESCONHECIDO.
    const step = stepFalso({ esgotado: true })

    const resultado = await toStepRunner(step).tryRun('x', async () => {
      throw new CoreRejeitouIntegracaoError('422 payload rejeitado')
    })

    expect(resultado).toEqual({
      ok: false,
      failure: {
        code: 'CORE_REJEITOU_INTEGRACAO',
        mensagem: '422 payload rejeitado',
      },
    })
  })

  it('erro inesperado vira ERRO_DESCONHECIDO, sem derrubar a run', async () => {
    const step = stepFalso({ esgotado: true })

    await expect(
      toStepRunner(step).tryRun('x', async () => {
        throw new TypeError('fetch explodiu')
      })
    ).resolves.toEqual({
      ok: false,
      failure: { code: 'ERRO_DESCONHECIDO', mensagem: 'fetch explodiu' },
    })
  })

  it('não executa a função fora do passo', async () => {
    const fn = vi.fn(async () => 'x')
    const step: StepTools = {
      run: vi.fn(async () => 'memoizado'),
      waitForEvent: vi.fn(async () => null),
    }

    const resultado = await toStepRunner(step).tryRun('x', fn)

    expect(resultado).toEqual({ ok: true, value: 'memoizado' })
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('toStepRunner — waitFor', () => {
  const ESPERA = {
    sinal: 'venda/nota.retornada',
    correlacaoPor: 'vendaId',
    prazo: '15m',
  }

  it('traduz correlacaoPor no `match` do motor, com o prefixo `data.`', async () => {
    const step = stepFalso({ evento: { data: { vendaId: 'V-1' } } })

    await toStepRunner(step).waitFor('aguardar-nota-fiscal', ESPERA)

    // O prefixo é conhecimento do adaptador: o use case só sabe qual campo
    // identifica a run. Sem ele o `match` não resolve e a espera nunca casa.
    expect(step.esperas).toEqual([
      {
        id: 'aguardar-nota-fiscal',
        opts: {
          event: 'venda/nota.retornada',
          match: 'data.vendaId',
          timeout: '15m',
        },
      },
    ])
  })

  it('devolve o `data` pelado — envelope do evento é detalhe de transporte', async () => {
    const step = stepFalso({
      evento: {
        data: { vendaId: 'V-1', nota: { Status: 'AUTORIZADA' } },
        // O SDK ainda entrega name/id/ts; nada disso interessa a quem esperava.
        ...{ name: 'venda/nota.retornada', id: 'evt-1', ts: 1 },
      },
    })

    await expect(
      toStepRunner(step).waitFor('aguardar-nota-fiscal', ESPERA)
    ).resolves.toEqual({ vendaId: 'V-1', nota: { Status: 'AUTORIZADA' } })
  })

  it('prazo esgotado devolve null, e não lança', async () => {
    // É o caminho de contingência: o autorizador que não respondeu não é um
    // defeito, é um estado que o use case precisa tratar.
    const step = stepFalso({ evento: null })

    await expect(
      toStepRunner(step).waitFor('aguardar-nota-fiscal', ESPERA)
    ).resolves.toBeNull()
  })
})
