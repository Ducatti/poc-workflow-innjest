import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyPluginAsync } from 'fastify'
import type { VendaController } from '../controllers/venda.controller.js'
import { ErrorResponseSchema } from '../schemas/product.schemas.js'
import {
  RetornoFiscalAceitoSchema,
  RetornoFiscalBodySchema,
  VendaAceitaSchema,
  VendaBodySchema,
} from '../schemas/venda.schemas.js'

/**
 * Registrado sob o prefixo `/integracoes`, e não `/integracoes/vendas` com uma
 * rota `'/'`: aquele arranjo publica o caminho como `/integracoes/vendas/` — com
 * barra final — no OpenAPI, fora do padrão dos outros endpoints.
 */
export const ROTA_VENDA = '/vendas'
export const ROTA_RETORNO_FISCAL = '/vendas/nota-fiscal'

/**
 * Rotas do workflow de venda. Recebem o controller por parâmetro — quem monta o
 * grafo é o composition root.
 *
 * As duas respondem `202`, e por motivos diferentes:
 *
 * - `POST /` porque nada foi persistido nem emitido ainda;
 * - `POST /nota-fiscal` porque o retorno foi **aceito e publicado**, não porque
 *   a run já processou. Um `200` sugeriria que o estoque já baixou quando o
 *   autorizador recebe a resposta, e ele desistiria de retentar cedo demais se
 *   nós tivéssemos falhado depois.
 */
export function vendaRoutes(
  controller: VendaController
): FastifyPluginAsync {
  return async app => {
    const routes = app.withTypeProvider<TypeBoxTypeProvider>()

    routes.post(
      ROTA_VENDA,
      {
        schema: {
          tags: ['vendas'],
          summary: 'Registrar uma venda do PDV',
          description:
            'Valida a forma do payload e publica o evento que dispara o ' +
            'workflow: persistir a venda, solicitar o documento fiscal, ' +
            'aguardar a autorização e baixar o estoque. Falhas são reportadas ' +
            'no callbackUrl informado.',
          body: VendaBodySchema,
          response: {
            202: VendaAceitaSchema,
            400: ErrorResponseSchema,
          },
        },
      },
      async (req, reply) => {
        const resposta = await controller.receberVenda(req.body)
        return reply.status(202).send(resposta)
      }
    )

    routes.post(
      ROTA_RETORNO_FISCAL,
      {
        schema: {
          tags: ['vendas'],
          summary: 'Receber o veredito do autorizador fiscal',
          description:
            'Webhook chamado pelo emissor quando a SEFAZ responde. Publica o ' +
            'sinal que reacorda a run suspensa daquela venda, correlacionada ' +
            'por Venda_Id. Não inicia workflow nenhum.',
          body: RetornoFiscalBodySchema,
          response: {
            202: RetornoFiscalAceitoSchema,
            400: ErrorResponseSchema,
          },
        },
      },
      async (req, reply) => {
        const resposta = await controller.receberRetornoFiscal(req.body)
        return reply.status(202).send(resposta)
      }
    )
  }
}
