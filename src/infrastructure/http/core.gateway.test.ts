import { describe, expect, it } from 'vitest'
import { createArtigo } from '../../domain/entities/artigo.js'
import { createPreco } from '../../domain/entities/preco.js'
import { CoreRejeitouIntegracaoError } from '../../domain/errors/domain.errors.js'
import { createLoggerSpy } from '../../test/fakes.js'
import { chamadaDe, createFetchSpy } from '../../test/fetch-spy.js'
import { ARTIGO_COMPLETO, PRECO_VAREJO } from '../../test/payloads.js'
import {
  CoreHttpGateway,
  ROTA_ARTIGO,
  ROTA_PRECO,
  ROTA_SKU,
} from './core.gateway.js'

const CONFIG = {
  baseUrl: 'http://core-mock:8080',
  apiKey: 'dev-key',
  timeoutMs: 5000,
}

function montar(resposta: Response = new Response('{}', { status: 200 })) {
  const fetchImpl = createFetchSpy(resposta)
  const logger = createLoggerSpy()
  const gateway = new CoreHttpGateway(CONFIG, logger, fetchImpl)

  return { fetchImpl, logger, gateway, chamada: () => chamadaDe(fetchImpl) }
}

const ARTIGO = createArtigo(ARTIGO_COMPLETO, 0)

describe('CoreHttpGateway', () => {
  it('POSTa o artigo na rota /Artigo', async () => {
    const { gateway, chamada } = montar()

    await gateway.integrarArtigo(ARTIGO)

    expect(chamada().url).toBe(`${CONFIG.baseUrl}${ROTA_ARTIGO}`)
    expect(chamada().body).toMatchObject({ Artigo_Sku: 'SKU-001' })
    expect(chamada().body).not.toHaveProperty('Skus')
  })

  it('POSTa o SKU na rota /SKU com a referência ao pai', async () => {
    const { gateway, chamada } = montar()

    await gateway.integrarSku(ARTIGO.skus[0])

    expect(chamada().url).toBe(`${CONFIG.baseUrl}${ROTA_SKU}`)
    expect(chamada().body).toMatchObject({
      Artigo_Sku: 'SKU-001',
      Sku: 'SKU-001-PRETO-M',
    })
  })

  it('POSTa o preço na rota /Preco', async () => {
    const { gateway, chamada } = montar()

    await gateway.integrarPreco(createPreco(PRECO_VAREJO, 0))

    expect(chamada().url).toBe(`${CONFIG.baseUrl}${ROTA_PRECO}`)
    expect(chamada().body).toMatchObject({ PoliticaPreco_Codigo: 1 })
  })

  it('P-04: autentica com X-API-Key', async () => {
    const { gateway, chamada } = montar()

    await gateway.integrarArtigo(ARTIGO)

    expect(chamada().init.headers).toMatchObject({ 'x-api-key': 'dev-key' })
  })

  it('propaga a tradução de status do postJson', async () => {
    const { gateway } = montar(
      new Response('{"message":"rejeitado"}', {
        status: 422,
        statusText: 'Unprocessable Entity',
      })
    )

    await expect(gateway.integrarArtigo(ARTIGO)).rejects.toThrow(
      CoreRejeitouIntegracaoError
    )
  })

  it('RNF-07: a API key não vai para o log', async () => {
    const { gateway, logger } = montar()

    await gateway.integrarSku(ARTIGO.skus[0])

    const registrado = JSON.stringify(
      (logger.debug as unknown as { mock: { calls: unknown[] } }).mock.calls
    )
    expect(registrado).not.toContain('dev-key')
    expect(registrado).toContain('SKU-001-PRETO-M')
  })

  it('respeita o timeout configurado', async () => {
    const { gateway, chamada } = montar()

    await gateway.integrarArtigo(ARTIGO)

    expect(chamada().init.signal).toBeInstanceOf(AbortSignal)
  })
})
