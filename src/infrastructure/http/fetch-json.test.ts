import { describe, expect, it } from 'vitest'
import {
  CallbackIndisponivelError,
  CallbackRejeitadoError,
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
} from '../../domain/errors/domain.errors.js'
import { chamadaDe, createFetchSpy } from '../../test/fetch-spy.js'
import {
  ERROS_DO_CALLBACK,
  ERROS_DO_CORE,
  MAX_CORPO_ERRO,
  postJson,
  retryAfterEm,
} from './fetch-json.js'

function resposta(
  status: number,
  {
    corpo = '',
    statusText = '',
    headers = {},
  }: { corpo?: string; statusText?: string; headers?: Record<string, string> } = {}
): Response {
  // 204/205/304 não admitem corpo — o construtor de Response recusa string vazia.
  const semCorpo = [204, 205, 304].includes(status)
  return new Response(semCorpo ? null : corpo, { status, statusText, headers })
}

const enviar = (fetchImpl: typeof fetch, erros = ERROS_DO_CORE) =>
  postJson({
    url: 'http://core/api/IntegracaoProduto/Artigo',
    body: { Artigo_Sku: 'SKU-001' },
    timeoutMs: 1000,
    erros,
    headers: { 'x-api-key': 'segredo' },
    fetchImpl,
  })

describe('postJson — sucesso', () => {
  it.each([200, 201, 204])('resolve em %s', async status => {
    await expect(enviar(createFetchSpy(resposta(status)))).resolves.toBeUndefined()
  })

  it('não parseia o corpo de sucesso — JSON inválido não vira erro', async () => {
    const fetchImpl = createFetchSpy(resposta(200, { corpo: 'não é json' }))

    await expect(enviar(fetchImpl)).resolves.toBeUndefined()
  })

  it('envia método, headers e body serializado', async () => {
    const fetchImpl = createFetchSpy(resposta(200))

    await enviar(fetchImpl)

    const { url, init, body } = chamadaDe(fetchImpl)
    expect(url).toBe('http://core/api/IntegracaoProduto/Artigo')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      'x-api-key': 'segredo',
    })
    expect(body).toEqual({ Artigo_Sku: 'SKU-001' })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('postJson — retentável', () => {
  it.each([500, 502, 503, 504])('%s vira CoreIndisponivelError', async status => {
    await expect(enviar(createFetchSpy(resposta(status)))).rejects.toThrow(
      CoreIndisponivelError
    )
  })

  it.each([408, 429])(
    '%s vira CoreIndisponivelError, apesar de ser 4xx',
    async status => {
      await expect(enviar(createFetchSpy(resposta(status)))).rejects.toThrow(
        CoreIndisponivelError
      )
    }
  )

  it('propaga o Retry-After do 429', async () => {
    const fetchImpl = createFetchSpy(
      resposta(429, { headers: { 'retry-after': '5' } })
    )

    try {
      await enviar(fetchImpl)
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect((erro as CoreIndisponivelError).retryAfterSegundos).toBe(5)
    }
  })

  it('erro de conexão vira CoreIndisponivelError', async () => {
    const fetchImpl = createFetchSpy(() => {
      throw new TypeError('fetch failed')
    })

    await expect(enviar(fetchImpl)).rejects.toThrow(
      /Falha de conexão.*fetch failed/
    )
  })

  it('timeout vira CoreIndisponivelError', async () => {
    // AbortSignal.timeout rejeita com TimeoutError, não AbortError — o caminho
    // que a intuição erra.
    const fetchImpl = createFetchSpy(() => {
      throw new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError'
      )
    })

    await expect(enviar(fetchImpl)).rejects.toBeInstanceOf(CoreIndisponivelError)
  })

  it('rejeição com valor não-Error ainda produz mensagem legível', async () => {
    const fetchImpl = createFetchSpy(() => {
      throw 'socket morreu'
    })

    await expect(enviar(fetchImpl)).rejects.toThrow(/socket morreu/)
  })
})

describe('postJson — não-retentável', () => {
  it.each([400, 401, 403, 404, 422])(
    '%s vira CoreRejeitouIntegracaoError',
    async status => {
      await expect(enviar(createFetchSpy(resposta(status)))).rejects.toThrow(
        CoreRejeitouIntegracaoError
      )
    }
  )

  it('inclui status, statusText e corpo na mensagem', async () => {
    const fetchImpl = createFetchSpy(
      resposta(422, {
        statusText: 'Unprocessable Entity',
        corpo: '{"message":"payload rejeitado"}',
      })
    )

    await expect(enviar(fetchImpl)).rejects.toThrow(
      '422 Unprocessable Entity — {"message":"payload rejeitado"}'
    )
  })

  it('trunca corpo grande', async () => {
    const fetchImpl = createFetchSpy(
      resposta(400, { corpo: 'x'.repeat(MAX_CORPO_ERRO + 100) })
    )

    try {
      await enviar(fetchImpl)
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      const mensagem = (erro as Error).message
      expect(mensagem).toContain('…')
      expect(mensagem.length).toBeLessThan(MAX_CORPO_ERRO + 60)
    }
  })

  it('corpo vazio não deixa separador solto na mensagem', async () => {
    const fetchImpl = createFetchSpy(resposta(404, { statusText: 'Not Found' }))

    await expect(enviar(fetchImpl)).rejects.toThrow(/^404 Not Found$/)
  })

  it('corpo ilegível não mascara o status', async () => {
    const fetchImpl = createFetchSpy(
      () =>
        ({
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          headers: new Headers(),
          text: async () => {
            throw new Error('stream já consumido')
          },
        }) as unknown as Response
    )

    await expect(enviar(fetchImpl)).rejects.toThrow(/^400 Bad Request$/)
  })

  it('RNF-07: a API key não aparece na mensagem de erro', async () => {
    const fetchImpl = createFetchSpy(resposta(500, { corpo: 'boom' }))

    try {
      await enviar(fetchImpl)
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect((erro as Error).message).not.toContain('segredo')
    }
  })
})

describe('postJson — o código de erro identifica o serviço', () => {
  it('a mesma política produz códigos distintos por destino', async () => {
    // Reportar falha de callback como CORE_INDISPONIVEL manda o plantão
    // investigar o core, que está saudável.
    const indisponivel = createFetchSpy(resposta(503))
    const rejeitado = createFetchSpy(resposta(404))

    await expect(enviar(indisponivel, ERROS_DO_CORE)).rejects.toBeInstanceOf(
      CoreIndisponivelError
    )
    await expect(
      enviar(indisponivel, ERROS_DO_CALLBACK)
    ).rejects.toBeInstanceOf(CallbackIndisponivelError)

    await expect(enviar(rejeitado, ERROS_DO_CORE)).rejects.toBeInstanceOf(
      CoreRejeitouIntegracaoError
    )
    await expect(enviar(rejeitado, ERROS_DO_CALLBACK)).rejects.toBeInstanceOf(
      CallbackRejeitadoError
    )
  })

  it('falha de conexão também carrega o código do destino', async () => {
    const semRede = createFetchSpy(() => {
      throw new TypeError('fetch failed')
    })

    await expect(enviar(semRede, ERROS_DO_CALLBACK)).rejects.toMatchObject({
      code: 'CALLBACK_INDISPONIVEL',
    })
  })

  it('o Retry-After é propagado nos dois destinos', async () => {
    const throttled = createFetchSpy(
      resposta(429, { headers: { 'retry-after': '7' } })
    )

    await expect(enviar(throttled, ERROS_DO_CALLBACK)).rejects.toMatchObject({
      code: 'CALLBACK_INDISPONIVEL',
      retryAfterSegundos: 7,
    })
  })
})

describe('retryAfterEm', () => {
  it('devolve undefined sem o header', () => {
    expect(retryAfterEm(resposta(429))).toBeUndefined()
  })

  it.each([
    ['5', 5],
    ['0.4', 1],
    ['120', 120],
  ])('interpreta %s segundos como %i', (bruto, esperado) => {
    expect(retryAfterEm(resposta(429, { headers: { 'retry-after': bruto } }))).toBe(
      esperado
    )
  })

  it.each(['0', '-3'])('ignora valor não positivo (%s)', bruto => {
    expect(
      retryAfterEm(resposta(429, { headers: { 'retry-after': bruto } }))
    ).toBeUndefined()
  })

  it('interpreta HTTP-date relativa ao agora', () => {
    const agora = Date.parse('2026-08-07T14:00:00Z')
    const daqui30s = new Date(agora + 30_000).toUTCString()

    expect(
      retryAfterEm(
        resposta(429, { headers: { 'retry-after': daqui30s } }),
        () => agora
      )
    ).toBe(30)
  })

  it('ignora HTTP-date no passado', () => {
    const agora = Date.parse('2026-08-07T14:00:00Z')
    const passado = new Date(agora - 30_000).toUTCString()

    expect(
      retryAfterEm(
        resposta(429, { headers: { 'retry-after': passado } }),
        () => agora
      )
    ).toBeUndefined()
  })

  it('ignora header inválido em vez de inventar atraso', () => {
    expect(
      retryAfterEm(resposta(429, { headers: { 'retry-after': 'logo' } }))
    ).toBeUndefined()
  })
})
