import { describe, expect, it } from 'vitest'
import { createVenda } from '../../domain/entities/venda.js'
import {
  EmissorFiscalIndisponivelError,
  EmissorFiscalRejeitouError,
} from '../../domain/errors/domain.errors.js'
import { createLoggerSpy } from '../../test/fakes.js'
import { chamadaDe, createFetchSpy, type FetchHandler } from '../../test/fetch-spy.js'
import { VENDA_COMPLETA } from '../../test/payloads.js'
import { EmissorFiscalHttpGateway, ROTA_EMISSAO } from './emissor-fiscal.gateway.js'

const CONFIG = {
  baseUrl: 'http://fiscal-mock:8082',
  apiKey: 'chave-secreta',
  timeoutMs: 5000,
  retornoUrl: 'http://app:3000/integracoes/vendas/nota-fiscal',
}

const VENDA = createVenda(VENDA_COMPLETA)

function aceite(corpo: unknown = { Protocolo: 'ENV-000001' }, status = 202) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function montar(handler: Response | FetchHandler) {
  const fetchSpy = createFetchSpy(handler)
  const logger = createLoggerSpy()
  const gateway = new EmissorFiscalHttpGateway(CONFIG, logger, fetchSpy)

  return { fetchSpy, logger, gateway }
}

describe('EmissorFiscalHttpGateway — solicitação aceita', () => {
  it('devolve o protocolo de recebimento, não o de autorização', async () => {
    // O contrato é assíncrono: quando este método retorna, a SEFAZ ainda não
    // se manifestou. O protocolo serve para rastrear a solicitação se a
    // autorização nunca chegar.
    const { gateway } = montar(aceite())

    await expect(gateway.solicitarEmissao(VENDA)).resolves.toEqual({
      protocolo: 'ENV-000001',
    })
  })

  it('posta na rota de emissão com a API key no header', async () => {
    const { gateway, fetchSpy } = montar(aceite())

    await gateway.solicitarEmissao(VENDA)

    const chamada = chamadaDe(fetchSpy)
    expect(chamada.url).toBe(`${CONFIG.baseUrl}${ROTA_EMISSAO}`)
    expect(chamada.init.method).toBe('POST')
    expect(chamada.init.headers).toMatchObject({ 'x-api-key': 'chave-secreta' })
  })

  it('manda a RetornoUrl no corpo — é como o emissor sabe onde devolver', async () => {
    const { gateway, fetchSpy } = montar(aceite())

    await gateway.solicitarEmissao(VENDA)

    expect(chamadaDe(fetchSpy).body).toMatchObject({
      Venda_Id: 'VENDA-2026-0001',
      RetornoUrl: CONFIG.retornoUrl,
      ValorTotal: 169.8,
    })
  })

  it('corpo ausente não invalida o envio: a solicitação foi aceita', async () => {
    // Perder o protocolo é problema de rastreabilidade, não motivo para
    // reenviar uma nota que já está em processamento.
    const { gateway } = montar(new Response('', { status: 202 }))

    await expect(gateway.solicitarEmissao(VENDA)).resolves.toEqual({
      protocolo: 'sem-protocolo',
    })
  })

  it('corpo ilegível também não', async () => {
    const { gateway } = montar(new Response('não é json', { status: 202 }))

    await expect(gateway.solicitarEmissao(VENDA)).resolves.toEqual({
      protocolo: 'sem-protocolo',
    })
  })
})

describe('EmissorFiscalHttpGateway — falhas', () => {
  it.each([500, 502, 503, 429, 408])(
    'status %s é EMISSOR_INDISPONIVEL — vale retentar',
    async status => {
      const { gateway } = montar(
        new Response(JSON.stringify({ message: 'x' }), { status })
      )

      await expect(gateway.solicitarEmissao(VENDA)).rejects.toBeInstanceOf(
        EmissorFiscalIndisponivelError
      )
    }
  )

  it.each([400, 401, 404, 422])(
    'status %s é EMISSOR_REJEITOU_EMISSAO — o payload não melhora sozinho',
    async status => {
      const { gateway } = montar(
        new Response(JSON.stringify({ message: 'recusado' }), { status })
      )

      await expect(gateway.solicitarEmissao(VENDA)).rejects.toBeInstanceOf(
        EmissorFiscalRejeitouError
      )
    }
  )

  it('falha de conexão vira EMISSOR_INDISPONIVEL', async () => {
    const { gateway } = montar(() => {
      throw new TypeError('fetch failed')
    })

    await expect(gateway.solicitarEmissao(VENDA)).rejects.toBeInstanceOf(
      EmissorFiscalIndisponivelError
    )
  })

  it('respeita o Retry-After de um 429', async () => {
    const { gateway } = montar(
      new Response('', { status: 429, headers: { 'retry-after': '7' } })
    )

    await expect(gateway.solicitarEmissao(VENDA)).rejects.toMatchObject({
      retryAfterSegundos: 7,
    })
  })

  it('a API key nunca aparece em log nem em mensagem de erro', async () => {
    // Mensagem de erro vira corpo de callback, e callback vai para fora.
    const { gateway, logger } = montar(
      new Response(JSON.stringify({ message: 'recusado' }), { status: 422 })
    )

    await expect(gateway.solicitarEmissao(VENDA)).rejects.toThrow()

    const logado = JSON.stringify([
      ...(logger.debug as unknown as { mock: { calls: unknown[] } }).mock.calls,
    ])
    expect(logado).not.toContain('chave-secreta')
  })
})
