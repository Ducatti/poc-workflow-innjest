import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { EnfileirarVendaUseCase } from '../../application/use-cases/enfileirar-venda.usecase.js'
import { RegistrarRetornoFiscalUseCase } from '../../application/use-cases/registrar-retorno-fiscal.usecase.js'
import {
  createNotaFiscal,
  type CreateNotaFiscalInput,
} from '../../domain/entities/nota-fiscal.js'
import { createVenda, type CreateVendaInput } from '../../domain/entities/venda.js'
import {
  CALLBACK_URL,
  createAppDependencies,
  createIntegrationQueueSpy,
  createLoggerSpy,
} from '../../test/fakes.js'
import {
  comVenda,
  NOTA_AUTORIZADA,
  NOTA_REJEITADA,
  VENDA_COMPLETA,
  VENDA_MINIMA,
} from '../../test/payloads.js'
import { buildServer } from './server.js'

/**
 * Integração via `app.inject()`: exercita schema, controller, presenter e error
 * handler sem abrir porta e sem tocar em Inngest, emissor ou banco de verdade.
 */
async function montar() {
  const queue = createIntegrationQueueSpy('evt-venda')
  const logger = createLoggerSpy()

  const app = await buildServer(
    createAppDependencies({
      logger,
      enfileirarVenda: new EnfileirarVendaUseCase(queue, logger),
      registrarRetornoFiscal: new RegistrarRetornoFiscalUseCase(queue, logger),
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

const ENVELOPE = { callbackUrl: CALLBACK_URL, payload: VENDA_COMPLETA }

describe('POST /integracoes/vendas', () => {
  it('aceita o cupom com 202 e publica o evento', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas',
      payload: ENVELOPE,
    })

    // 202 e não 200: nada foi persistido nem emitido ainda.
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({
      data: {
        requestId: 'VENDA-2026-0001',
        eventId: 'evt-venda',
        vendaId: 'VENDA-2026-0001',
        itens: 2,
      },
    })
    expect(queue.vendas[0].venda).toEqual(VENDA_COMPLETA)
  })

  it('aceita o cupom mínimo', async () => {
    const { app } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas',
      payload: { callbackUrl: CALLBACK_URL, payload: VENDA_MINIMA },
    })

    expect(res.statusCode).toBe(202)
    expect(res.json().data).toMatchObject({ itens: 1 })
  })

  it.each([
    ['callbackUrl ausente', { payload: VENDA_COMPLETA }],
    ['callbackUrl relativa', { callbackUrl: '/hooks', payload: VENDA_COMPLETA }],
    ['payload ausente', { callbackUrl: CALLBACK_URL }],
    ['payload como array', { callbackUrl: CALLBACK_URL, payload: [VENDA_COMPLETA] }],
    ['requestId vazio', { requestId: '', ...ENVELOPE }],
  ])('400 para %s', async (_caso, payload) => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas',
      payload,
    })

    expect(res.statusCode).toBe(400)
    expect(queue.vendas).toEqual([])
  })

  it.each([
    ['Venda_Id ausente', { Venda_Id: undefined }],
    ['Itens vazio', { Itens: [] }],
    ['Pagamentos vazio', { Pagamentos: [] }],
    ['Quantidade zero', { Itens: [{ ...VENDA_MINIMA.Itens[0], Quantidade: 0 }] }],
    ['ValorUnitario como texto', { Itens: [{ ...VENDA_MINIMA.Itens[0], ValorUnitario: 'dez' }] }],
    ['NumeroItem zero', { Itens: [{ ...VENDA_MINIMA.Itens[0], NumeroItem: 0 }] }],
  ])('400 no schema para %s, sem publicar evento', async (_caso, patch) => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas',
      payload: {
        callbackUrl: CALLBACK_URL,
        payload: { ...VENDA_MINIMA, ...patch },
      },
    })

    expect(res.statusCode).toBe(400)
    expect(queue.vendas).toEqual([])
  })

  it('forma de pagamento desconhecida passa no schema e morre no domínio', async () => {
    // Divisão de papéis: o schema garante forma (é string), a lista fechada é
    // regra de negócio e mora na factory, executada no primeiro passo do
    // workflow. O 202 sai e a run recusa com callback.
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas',
      payload: {
        callbackUrl: CALLBACK_URL,
        payload: comVenda({ Pagamentos: [{ Forma: 'BOLETO', Valor: 169.8 }] }),
      },
    })

    expect(res.statusCode).toBe(202)
    expect(queue.vendas).toHaveLength(1)
    expect(() => createVenda(queue.vendas[0].venda)).toThrow(/Forma deve ser uma de/)
  })
})

describe('POST /integracoes/vendas/nota-fiscal', () => {
  it('aceita o retorno autorizado e publica o sinal', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas/nota-fiscal',
      payload: NOTA_AUTORIZADA,
    })

    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({
      data: {
        vendaId: 'VENDA-2026-0001',
        status: 'AUTORIZADA',
        eventId: 'evt-venda',
      },
    })
    expect(queue.retornosFiscais).toEqual([
      { vendaId: 'VENDA-2026-0001', nota: NOTA_AUTORIZADA },
    ])
  })

  it('aceita a rejeição — a run precisa acordar dos dois jeitos', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas/nota-fiscal',
      payload: NOTA_REJEITADA,
    })

    expect(res.statusCode).toBe(202)
    expect(res.json().data.status).toBe('REJEITADA')
    expect(queue.retornosFiscais).toHaveLength(1)
  })

  it('400 quando o retorno viola invariante de domínio, sem publicar', async () => {
    // O 400 é o que faz o emissor corrigir o retorno, em vez de deixar a run
    // pendurada até o prazo com um sinal que ela não sabe interpretar.
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas/nota-fiscal',
      payload: { ...NOTA_AUTORIZADA, ChaveAcesso: null },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('ChaveAcesso é obrigatória')
    expect(queue.retornosFiscais).toEqual([])
  })

  it('400 quando Venda_Id não vem — não há run para acordar', async () => {
    const { app, queue } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: '/integracoes/vendas/nota-fiscal',
      payload: { Status: 'AUTORIZADA' },
    })

    expect(res.statusCode).toBe(400)
    expect(queue.retornosFiscais).toEqual([])
  })

  it('repassa o XML sem interpretar', async () => {
    const { app, queue } = await montar()

    await app.inject({
      method: 'POST',
      url: '/integracoes/vendas/nota-fiscal',
      payload: { ...NOTA_AUTORIZADA, Xml: '<nfeProc>x</nfeProc>' },
    })

    expect(queue.retornosFiscais[0].nota).toMatchObject({
      Xml: '<nfeProc>x</nfeProc>',
    })
  })
})

describe('exemplos do OpenAPI de venda', () => {
  async function exemploDe(app: FastifyInstance, rota: string) {
    const res = await app.inject({ method: 'GET', url: '/docs/json' })
    const midia = res.json().paths[rota].post.requestBody.content['application/json']

    expect(midia.example, `sem exemplo de corpo em ${rota}`).toBeDefined()
    return midia.example
  }

  it.each([
    '/integracoes/vendas',
    '/integracoes/vendas/nota-fiscal',
  ])('o exemplo de %s é uma requisição aceita', async rota => {
    const { app } = await montar()

    const res = await app.inject({
      method: 'POST',
      url: rota,
      payload: await exemploDe(app, rota),
    })

    expect(res.statusCode).toBe(202)
  })

  it('o exemplo de venda passa nas invariantes, não só no schema', async () => {
    // Guarda contra o modo de falha real: um exemplo que passa no schema e
    // morre no `validar-venda` faz a primeira experiência de quem abre /docs
    // ser uma run vermelha.
    const { app } = await montar()

    const exemplo = await exemploDe(app, '/integracoes/vendas')

    expect(() => createVenda(exemplo.payload as CreateVendaInput)).not.toThrow()
  })

  it('o exemplo de retorno fiscal passa nas invariantes', async () => {
    const { app } = await montar()

    const exemplo = await exemploDe(app, '/integracoes/vendas/nota-fiscal')

    expect(() =>
      createNotaFiscal(exemplo as CreateNotaFiscalInput)
    ).not.toThrow()
  })

  it('o exemplo não fixa requestId — o Venda_Id já é a chave de idempotência', async () => {
    const { app } = await montar()

    const exemplo = await exemploDe(app, '/integracoes/vendas')

    // Diferente de produtos/preços, aqui um Venda_Id fixo é o comportamento
    // correto: o mesmo cupom não deve virar duas runs. Quem quiser repetir o
    // "Try it out" troca o Venda_Id.
    expect(exemplo).not.toHaveProperty('requestId')
    expect(exemplo.payload.Venda_Id).toBe('VENDA-2026-0001')
  })
})
