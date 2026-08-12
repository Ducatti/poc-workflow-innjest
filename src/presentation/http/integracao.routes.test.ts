import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { EnfileirarIntegracaoPrecosUseCase } from '../../application/use-cases/enfileirar-integracao-precos.usecase.js'
import { EnfileirarIntegracaoProdutosUseCase } from '../../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import { VerificarProntidaoUseCase } from '../../application/use-cases/verificar-prontidao.usecase.js'
import {
  createArtigo,
  type CreateArtigoInput,
} from '../../domain/entities/artigo.js'
import { createPreco, type CreatePrecoInput } from '../../domain/entities/preco.js'
import {
  CALLBACK_URL,
  createAppDependencies,
  createDatabaseProbeStub,
  createIntegrationQueueSpy,
  createLoggerSpy,
} from '../../test/fakes.js'
import { PAYLOAD_PRECOS, PAYLOAD_PRODUTOS } from '../../test/payloads.js'
import { buildServer } from './server.js'

/**
 * Integração via `app.inject()`: exercita schema, controller, presenter e error
 * handler sem abrir porta e sem tocar em Inngest, core ou banco de verdade.
 */
async function montar({ bancoSaudavel = true } = {}) {
  const queue = createIntegrationQueueSpy('evt-teste')
  const logger = createLoggerSpy()

  const app = await buildServer(
    createAppDependencies({
      logger,
      enfileirarProdutos: new EnfileirarIntegracaoProdutosUseCase(queue, logger),
      enfileirarPrecos: new EnfileirarIntegracaoPrecosUseCase(queue, logger),
      verificarProntidao: new VerificarProntidaoUseCase(
        createDatabaseProbeStub(bancoSaudavel),
        logger
      ),
    }),
    { logger: false }
  )

  abertos.push(app)
  return { app, queue }
}

const abertos: FastifyInstance[] = []

afterEach(async () => {
  await Promise.all(abertos.splice(0).map(app => app.close()))
})

const ENVELOPE_PRODUTOS = {
  callbackUrl: CALLBACK_URL,
  payload: PAYLOAD_PRODUTOS,
}

describe('POST /integracoes/produtos', () => {
  it('CA-01: aceita o payload do prompt com 202 e publica o evento', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: { requestId: 'req-1', ...ENVELOPE_PRODUTOS },
    })

    // 202 e não 200: nada foi integrado ainda.
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({
      data: {
        requestId: 'req-1',
        eventId: 'evt-teste',
        artigos: 2,
        skus: 2,
      },
    })
    expect(queue.produtos).toHaveLength(1)
    expect(queue.produtos[0]).toEqual({
      requestId: 'req-1',
      callbackUrl: CALLBACK_URL,
      artigos: PAYLOAD_PRODUTOS,
    })
  })

  it('RF-03: gera requestId quando o cliente não informa', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: ENVELOPE_PRODUTOS,
    })

    expect(res.statusCode).toBe(202)
    expect(res.json().data.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    )
    expect(queue.produtos[0].requestId).toBe(res.json().data.requestId)
  })

  it('CA-02: 400 sem publicar evento quando falta Artigo_Sku', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: {
        callbackUrl: CALLBACK_URL,
        payload: [{ Descricao: 'x', Ncm: '12345678', OrigemMercadoria: 0, Tags: [], Skus: [{ Sku: 'S', Imagens: [] }] }],
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('Artigo_Sku')
    expect(queue.produtos).toEqual([])
  })

  it.each([
    ['callbackUrl ausente', { payload: PAYLOAD_PRODUTOS }],
    ['callbackUrl relativa', { callbackUrl: '/hooks', payload: PAYLOAD_PRODUTOS }],
    ['payload vazio', { callbackUrl: CALLBACK_URL, payload: [] }],
    ['payload ausente', { callbackUrl: CALLBACK_URL }],
    ['requestId vazio', { requestId: '', ...ENVELOPE_PRODUTOS }],
  ])('RF-02: 400 para %s', async (_caso, payload) => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload,
    })

    expect(res.statusCode).toBe(400)
    expect(queue.produtos).toEqual([])
  })

  it('400 quando o artigo vem sem SKU', async () => {
    const { app } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: {
        callbackUrl: CALLBACK_URL,
        payload: [{ ...PAYLOAD_PRODUTOS[1], Skus: [] }],
      },
    })

    expect(res.statusCode).toBe(400)
  })

  it('aceita o "Produto Mínimo" — só os campos obrigatórios', async () => {
    const { app } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: { callbackUrl: CALLBACK_URL, payload: [PAYLOAD_PRODUTOS[1]] },
    })

    expect(res.statusCode).toBe(202)
    expect(res.json().data).toMatchObject({ artigos: 1, skus: 1 })
  })

  it('preserva Desativacao: null e Vitrine4_Descricao: "" no evento publicado', async () => {
    const { app, queue } = await montar()

    await app.inject({
      method: 'POST',
      url: '/integracoes/produtos',
      payload: ENVELOPE_PRODUTOS,
    })

    // O evento carrega o payload do cliente sem transformação: quem valida e
    // normaliza é o domínio, dentro do workflow.
    expect(queue.produtos[0].artigos[0]).toMatchObject({
      Desativacao: null,
      Vitrine4_Descricao: '',
    })
  })
})

describe('POST /integracoes/precos', () => {
  it('CA-12: aceita o payload de preço do prompt com 202', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/precos',
      payload: {
        requestId: 'req-2',
        callbackUrl: CALLBACK_URL,
        payload: PAYLOAD_PRECOS,
      },
    })

    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({
      data: { requestId: 'req-2', eventId: 'evt-teste', precos: 1 },
    })
    expect(queue.precos[0].precos).toEqual(PAYLOAD_PRECOS)
  })

  it('preserva Sku: null, que significa preço no nível do artigo', async () => {
    const { app, queue } = await montar()

    await app.inject({
      method: 'POST',
      url: '/integracoes/precos',
      payload: { callbackUrl: CALLBACK_URL, payload: PAYLOAD_PRECOS },
    })

    expect(queue.precos[0].precos[0].Sku).toBeNull()
  })

  it.each([
    ['PoliticaPreco_Codigo ausente', { Artigo_Sku: 'A', Vigencia: '2026-01-01', PrecoVista: 1 }],
    ['Artigo_Sku ausente', { PoliticaPreco_Codigo: 1, Vigencia: '2026-01-01', PrecoVista: 1 }],
    ['PrecoVista ausente', { PoliticaPreco_Codigo: 1, Artigo_Sku: 'A', Vigencia: '2026-01-01' }],
    ['PrecoVista como texto', { PoliticaPreco_Codigo: 1, Artigo_Sku: 'A', Vigencia: '2026-01-01', PrecoVista: 'dez' }],
  ])('RF-02: 400 para %s', async (_caso, preco) => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/precos',
      payload: { callbackUrl: CALLBACK_URL, payload: [preco] },
    })

    expect(res.statusCode).toBe(400)
    expect(queue.precos).toEqual([])
  })
})

describe('GET /health/ready', () => {
  it('200 quando o banco responde', async () => {
    const { app } = await montar()

    const res = await app.inject({ method: 'GET', url: '/health/ready' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'ok', checks: { postgres: 'up' } })
  })

  it('CA-14: 503 quando o banco não responde', async () => {
    const { app } = await montar({ bancoSaudavel: false })

    const res = await app.inject({ method: 'GET', url: '/health/ready' })

    expect(res.statusCode).toBe(503)
    expect(res.json()).toEqual({
      status: 'degraded',
      checks: { postgres: 'down' },
    })
  })

  it('CA-14: /health continua 200 com o banco fora do ar', async () => {
    const { app } = await montar({ bancoSaudavel: false })

    // Liveness não pode depender de terceiro: senão o orquestrador mata o
    // container por causa de banco indisponível.
    const res = await app.inject({ method: 'GET', url: '/health' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'ok' })
  })
})

describe('endpoint do Inngest', () => {
  it('está registrado no caminho configurado', async () => {
    const { app } = await montar()

    const res = await app.inject({ method: 'GET', url: '/api/inngest' })

    // O handler responde (GET é metadados em dev); o importante é não ser 404,
    // que significaria que o servidor do Inngest nunca sincronizaria as funções.
    expect(res.statusCode).not.toBe(404)
  })
})

describe('exemplos do OpenAPI', () => {
  /**
   * Guarda contra o modo de falha real: sem exemplo de corpo inteiro, o Swagger
   * UI preenche opcional sem exemplo com `"string"` e monta uma requisição que
   * passa no schema mas quebra nas invariantes de domínio (`CodigoEAN: "string"`).
   * A primeira experiência de quem abre `/docs` era uma run vermelha.
   *
   * Este teste envia o exemplo publicado e exige 202: se alguém mexer no schema e
   * o exemplo parar de ser válido, a suíte avisa.
   */
  async function exemploDe(app: FastifyInstance, rota: string) {
    const res = await app.inject({ method: 'GET', url: '/docs/json' })
    // O `examples` do TypeBox sai no **media type object**, não no schema — é o
    // lugar do OpenAPI de onde o Swagger UI preenche o "Try it out".
    const midia = res.json().paths[rota].post.requestBody.content['application/json']

    expect(midia.example, `sem exemplo de corpo em ${rota}`).toBeDefined()
    return midia.example
  }

  it.each([
    ['/integracoes/produtos', 202],
    ['/integracoes/precos', 202],
  ])('o exemplo de %s é uma requisição aceita', async (rota, esperado) => {
    const { app } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: rota,
      payload: await exemploDe(app, rota),
    })

    expect(res.statusCode).toBe(esperado)
  })

  it.each(['/integracoes/produtos', '/integracoes/precos'])(
    'o exemplo de %s não fixa requestId — senão o Try it out roda 1x por 24h',
    async rota => {
      const { app, queue } = await montar()
      const exemplo = await exemploDe(app, rota)

      // `requestId` é chave de idempotência de 24h. Fixá-lo no exemplo publicado
      // fez o painel mostrar "Functions triggered: —" do segundo clique em diante,
      // como se o trigger estivesse quebrado.
      expect(exemplo).not.toHaveProperty('requestId')

      // Dois cliques seguidos no "Try it out".
      await app.inject({ method: 'POST', url: rota, payload: exemplo })
      await app.inject({ method: 'POST', url: rota, payload: exemplo })

      const enfileirados = [...queue.produtos, ...queue.precos]
      expect(enfileirados).toHaveLength(2)
      expect(enfileirados[0].requestId).not.toBe(enfileirados[1].requestId)
    }
  )

  it('o exemplo de produtos passa nas invariantes de domínio, não só no schema', async () => {
    const { app } = await montar()

    const exemplo = await exemploDe(app, '/integracoes/produtos')

    // É a validação que o workflow roda no primeiro passo. Se ela reprovar, o
    // 202 sai mas a run morre — que é exatamente o sintoma que originou o teste.
    expect(() =>
      exemplo.payload.map((artigo: CreateArtigoInput, i: number) =>
        createArtigo(artigo, i)
      )
    ).not.toThrow()
  })

  it('o exemplo de preços passa nas invariantes de domínio', async () => {
    const { app } = await montar()

    const exemplo = await exemploDe(app, '/integracoes/precos')

    expect(() =>
      exemplo.payload.map((preco: CreatePrecoInput, i: number) =>
        createPreco(preco, i)
      )
    ).not.toThrow()
  })
})
