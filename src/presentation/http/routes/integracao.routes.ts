import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyPluginAsync } from 'fastify'
import type { IntegracaoController } from '../controllers/integracao.controller.js'
import {
  IntegracaoPrecosAceitaSchema,
  IntegracaoPrecosBodySchema,
  IntegracaoProdutosAceitaSchema,
  IntegracaoProdutosBodySchema,
} from '../schemas/integracao.schemas.js'
import { ErrorResponseSchema } from '../schemas/product.schemas.js'

/**
 * Rotas de ingestão. Recebem o controller por parâmetro — quem monta o grafo é o
 * composition root.
 *
 * `202` e não `200`: quando a resposta sai, nada foi integrado ainda. Quem executa
 * é o workflow, chamando de volta o `/api/inngest` deste mesmo processo.
 */
export function integracaoRoutes(
  controller: IntegracaoController
): FastifyPluginAsync {
  return async app => {
    const routes = app.withTypeProvider<TypeBoxTypeProvider>()

    routes.post(
      '/produtos',
      {
        schema: {
          tags: ['integracoes'],
          summary: 'Enfileirar integração de artigos/SKUs',
          description:
            'Valida a forma do payload e publica o evento que dispara o workflow. ' +
            'A integração no core acontece de forma assíncrona; falhas são ' +
            'reportadas no callbackUrl informado.',
          body: IntegracaoProdutosBodySchema,
          response: {
            202: IntegracaoProdutosAceitaSchema,
            400: ErrorResponseSchema,
          },
        },
      },
      async (req, reply) => {
        const resposta = await controller.receberProdutos(req.body)
        return reply.status(202).send(resposta)
      }
    )

    routes.post(
      '/precos',
      {
        schema: {
          tags: ['integracoes'],
          summary: 'Enfileirar integração de tabela de preços',
          body: IntegracaoPrecosBodySchema,
          response: {
            202: IntegracaoPrecosAceitaSchema,
            400: ErrorResponseSchema,
          },
        },
      },
      async (req, reply) => {
        const resposta = await controller.receberPrecos(req.body)
        return reply.status(202).send(resposta)
      }
    )
  }
}
