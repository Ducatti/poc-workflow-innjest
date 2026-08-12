import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyPluginAsync } from 'fastify'
import type { HealthController } from '../controllers/health.controller.js'
import { ProntidaoResponseSchema } from '../schemas/integracao.schemas.js'
import { HealthResponseSchema } from '../schemas/product.schemas.js'

/**
 * `/health` é **liveness**: 200 se o processo está de pé, sem tocar em dependência
 * nenhuma. Não muda de comportamento com banco, core ou Inngest fora do ar — um
 * orquestrador que mate o container por causa de dependência externa transforma
 * indisponibilidade de terceiro em indisponibilidade da aplicação.
 *
 * `/health/ready` é **readiness**, e é lá que as dependências entram.
 */
export function healthRoutes(controller: HealthController): FastifyPluginAsync {
  return async app => {
    const routes = app.withTypeProvider<TypeBoxTypeProvider>()

    routes.get(
      '/health',
      {
        schema: {
          tags: ['health'],
          summary: 'Liveness — o processo está de pé',
          response: { 200: HealthResponseSchema },
        },
      },
      async () => ({
        status: 'ok' as const,
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        version: process.env.npm_package_version ?? '0.0.1',
      })
    )

    routes.get(
      '/health/ready',
      {
        schema: {
          tags: ['health'],
          summary: 'Readiness — as dependências respondem',
          response: {
            200: ProntidaoResponseSchema,
            503: ProntidaoResponseSchema,
          },
        },
      },
      async (_req, reply) => {
        const { statusCode, body } = await controller.prontidao()
        return reply.status(statusCode).send(body)
      }
    )
  }
}
