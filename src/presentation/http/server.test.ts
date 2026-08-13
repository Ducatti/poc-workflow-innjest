import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../main/config.js'
import { buildContainer, buildDependencies } from '../../main/container.js'
import { buildServer } from './server.js'

/**
 * Config explícita em vez do ambiente da máquina: nenhuma destas rotas fala com
 * core, Inngest ou banco de verdade — o teste exercita rotas, serialização dos
 * schemas e error handler via `app.inject()`, sem abrir porta.
 */
const CONFIG = loadConfig({
  // `logger: false` cala o Fastify, mas não o port `Logger` — este vem do
  // container, e o nível dele sai daqui.
  LOG_LEVEL: 'silent',
  CORE_BASE_URL: 'http://core-mock:8080',
  CORE_API_KEY: 'dev-key',
  DATABASE_URL: 'postgres://poc:poc@postgres:5432/poc',
  FISCAL_BASE_URL: 'http://fiscal-mock:8082',
  FISCAL_API_KEY: 'dev-key',
  FISCAL_RETORNO_URL: 'http://app:3000/integracoes/vendas/nota-fiscal',
  INNGEST_DEV: '1',
})

// Integração com o grafo REAL montado pelo composition root.
describe('HTTP', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildServer(buildDependencies(CONFIG, buildContainer(CONFIG)), {
      logger: false,
    })
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('GET /health', () => {
    it('responde 200 com o payload de saúde', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ status: 'ok' })
      expect(res.json().uptime).toBeGreaterThan(0)
      expect(Date.parse(res.json().timestamp)).not.toBeNaN()
    })
  })

  describe('GET /products', () => {
    it('responde 200 com { data, total } coerentes', async () => {
      const res = await app.inject({ method: 'GET', url: '/products' })
      const body = res.json()

      expect(res.statusCode).toBe(200)
      expect(body.total).toBe(body.data.length)
      expect(body.data.length).toBeGreaterThan(0)
    })

    it('serializa cada produto com id, name e price', async () => {
      const res = await app.inject({ method: 'GET', url: '/products' })

      for (const product of res.json().data) {
        expect(Object.keys(product).sort()).toEqual(['id', 'name', 'price'])
        expect(typeof product.price).toBe('number')
      }
    })
  })

  describe('GET /products/:id', () => {
    it('responde 200 com o produto pedido', async () => {
      const res = await app.inject({ method: 'GET', url: '/products/1' })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({
        data: { id: '1', name: 'Teclado mecânico', price: 450 },
      })
    })

    it('responde 404 no formato de erro padrão quando o id não existe', async () => {
      const res = await app.inject({ method: 'GET', url: '/products/999' })

      expect(res.statusCode).toBe(404)
      expect(res.json()).toEqual({
        error: { statusCode: 404, message: 'Produto 999 não encontrado' },
      })
    })
  })

  describe('rotas desconhecidas', () => {
    it('responde 404 para caminho inexistente', async () => {
      const res = await app.inject({ method: 'GET', url: '/nao-existe' })
      expect(res.statusCode).toBe(404)
    })
  })

  describe('documentação', () => {
    it('expõe o OpenAPI em /docs/json com as rotas registradas', async () => {
      const res = await app.inject({ method: 'GET', url: '/docs/json' })
      const spec = res.json()

      expect(res.statusCode).toBe(200)
      expect(spec.info.title).toBe('POC Workflow de Integração')
      expect(Object.keys(spec.paths)).toEqual(
        expect.arrayContaining([
          '/health',
          '/health/ready',
          '/products',
          '/products/{id}',
          '/integracoes/produtos',
          '/integracoes/precos',
        ])
      )
    })

    it('registra os schemas compartilhados como components reutilizáveis', async () => {
      const res = await app.inject({ method: 'GET', url: '/docs/json' })

      expect(Object.keys(res.json().components.schemas)).toEqual(
        expect.arrayContaining([
          'Product',
          'ProductResponse',
          'ErrorResponse',
          'IntegracaoProdutosBody',
          'IntegracaoPrecosBody',
          'IntegracaoProdutosAceita',
          'ProntidaoResponse',
        ])
      )
    })

    it('o endpoint do Inngest não aparece no contrato público', async () => {
      const res = await app.inject({ method: 'GET', url: '/docs/json' })

      expect(Object.keys(res.json().paths)).not.toContain('/api/inngest')
    })
  })
})
