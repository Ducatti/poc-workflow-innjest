import { describe, expect, it } from 'vitest'
import {
  criarRelatorioFalhas,
  criarResultado,
} from '../../domain/entities/integracao-resultado.js'
import {
  CallbackIndisponivelError,
  CallbackRejeitadoError,
} from '../../domain/errors/domain.errors.js'
import { CALLBACK_URL, createLoggerSpy } from '../../test/fakes.js'
import { chamadaDe, createFetchSpy } from '../../test/fetch-spy.js'
import {
  ClientCallbackHttpGateway,
  USER_AGENT,
} from './client-callback.gateway.js'

const RELATORIO = criarRelatorioFalhas({
  resultado: criarResultado({
    tipo: 'ARTIGO_SKU',
    recebidos: 4,
    integrados: 3,
    falhas: [
      {
        tipo: 'SKU',
        chave: 'FAIL-001',
        artigoSku: 'SKU-001',
        code: 'CORE_INDISPONIVEL',
        mensagem: '500 falha simulada',
      },
    ],
  }),
  requestId: 'req-1',
  runId: 'run-1',
  ocorridoEm: '2026-08-07T14:32:10.482Z',
})

function montar(resposta: Response = new Response('', { status: 200 })) {
  const fetchImpl = createFetchSpy(resposta)
  const gateway = new ClientCallbackHttpGateway(
    { timeoutMs: 5000 },
    createLoggerSpy(),
    fetchImpl
  )

  return { fetchImpl, gateway }
}

describe('ClientCallbackHttpGateway', () => {
  it('POSTa o relatório na URL recebida por parâmetro', async () => {
    const { fetchImpl, gateway } = montar()

    await gateway.notificarFalhas(CALLBACK_URL, RELATORIO)

    const { url, init, body } = chamadaDe(fetchImpl)
    expect(url).toBe(CALLBACK_URL)
    expect(init.method).toBe('POST')
    expect(body).toEqual(RELATORIO)
  })

  it('identifica-se com User-Agent', async () => {
    const { fetchImpl, gateway } = montar()

    await gateway.notificarFalhas(CALLBACK_URL, RELATORIO)

    expect(chamadaDe(fetchImpl).init.headers).toMatchObject({
      'user-agent': USER_AGENT,
    })
  })

  it('aceita qualquer 2xx e ignora o corpo da resposta', async () => {
    const { gateway } = montar(new Response('ok, obrigado', { status: 202 }))

    await expect(
      gateway.notificarFalhas(CALLBACK_URL, RELATORIO)
    ).resolves.toBeUndefined()
  })

  it('4xx é não-retentável — URL ou formato errado não melhora', async () => {
    const { gateway } = montar(new Response('', { status: 404 }))

    await expect(
      gateway.notificarFalhas(CALLBACK_URL, RELATORIO)
    ).rejects.toThrow(CallbackRejeitadoError)
  })

  it('5xx é retentável', async () => {
    const { gateway } = montar(new Response('', { status: 503 }))

    await expect(
      gateway.notificarFalhas(CALLBACK_URL, RELATORIO)
    ).rejects.toThrow(CallbackIndisponivelError)
  })

  it('URL inacessível é retentável', async () => {
    const gateway = new ClientCallbackHttpGateway(
      { timeoutMs: 100 },
      createLoggerSpy(),
      createFetchSpy(() => {
        throw new TypeError('fetch failed')
      })
    )

    await expect(
      gateway.notificarFalhas(CALLBACK_URL, RELATORIO)
    ).rejects.toThrow(CallbackIndisponivelError)
  })

  it('a falha do callback NÃO se disfarça de falha do core', async () => {
    // Sintoma real: o painel do Inngest mostrava
    // `CoreIndisponivelError: CORE_INDISPONIVEL: Falha de conexão com
    // https://cliente.exemplo.com/...` — apontando para o core, que estava de pé.
    const gateway = new ClientCallbackHttpGateway(
      { timeoutMs: 100 },
      createLoggerSpy(),
      createFetchSpy(() => {
        throw new TypeError('fetch failed')
      })
    )

    try {
      await gateway.notificarFalhas('https://cliente.inexistente/hooks', RELATORIO)
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect((erro as CallbackIndisponivelError).code).toBe(
        'CALLBACK_INDISPONIVEL'
      )
      expect((erro as Error).message).toContain('cliente.inexistente')
    }
  })
})
