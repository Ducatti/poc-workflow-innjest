import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import Fastify, { type FastifyServerOptions } from 'fastify'
import type { Inngest } from 'inngest'
import { serve } from 'inngest/fastify'
import type { Logger } from '../../application/ports/logger.js'
import type { EnfileirarIntegracaoPrecosUseCase } from '../../application/use-cases/enfileirar-integracao-precos.usecase.js'
import type { EnfileirarIntegracaoProdutosUseCase } from '../../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import type { EnfileirarVendaUseCase } from '../../application/use-cases/enfileirar-venda.usecase.js'
import type { GetProductUseCase } from '../../application/use-cases/get-product.usecase.js'
import type { ListProductsUseCase } from '../../application/use-cases/list-products.usecase.js'
import type { RegistrarRetornoFiscalUseCase } from '../../application/use-cases/registrar-retorno-fiscal.usecase.js'
import type { VerificarProntidaoUseCase } from '../../application/use-cases/verificar-prontidao.usecase.js'
import type { InngestFunctions } from '../inngest/functions/index.js'
import { HealthController } from './controllers/health.controller.js'
import { IntegracaoController } from './controllers/integracao.controller.js'
import { ProductController } from './controllers/product.controller.js'
import { VendaController } from './controllers/venda.controller.js'
import { internalError, mapClientError, mapDomainError } from './error-mapper.js'
import { healthRoutes } from './routes/health.routes.js'
import { integracaoRoutes } from './routes/integracao.routes.js'
import { productRoutes } from './routes/product.routes.js'
import { vendaRoutes } from './routes/venda.routes.js'
import { integracaoSharedSchemas } from './schemas/integracao.schemas.js'
import { sharedSchemas } from './schemas/product.schemas.js'
import { vendaSharedSchemas } from './schemas/venda.schemas.js'

/**
 * O motor de workflow, recebido pronto do composition root.
 *
 * O `serve()` do Inngest é o segundo adaptador de entrada da aplicação: o Inngest
 * chama de volta este endpoint para executar cada passo. Cliente e funções chegam
 * de fora porque quem os monta é `main/container.ts`.
 */
export interface InngestDependencies {
  client: Inngest
  functions: InngestFunctions
  /** Default `/api/inngest`. É o mesmo caminho que o compose passa no `-u`. */
  servePath: string
}

/**
 * Tudo que o adaptador HTTP precisa, recebido de fora. Nenhum
 * `container.resolve()` aqui dentro — trocar uma dependência num teste é
 * passar outro objeto, não mexer em estado global.
 */
export interface AppDependencies {
  logger: Logger
  listProducts: ListProductsUseCase
  getProduct: GetProductUseCase
  enfileirarProdutos: EnfileirarIntegracaoProdutosUseCase
  enfileirarPrecos: EnfileirarIntegracaoPrecosUseCase
  enfileirarVenda: EnfileirarVendaUseCase
  registrarRetornoFiscal: RegistrarRetornoFiscalUseCase
  verificarProntidao: VerificarProntidaoUseCase
  inngest: InngestDependencies
}

export interface BuildServerOptions {
  /**
   * Logger do Fastify — o pino **dele**, independente do port `Logger`.
   *
   * Desligue nos testes (`logger: false`) para não poluir a saída. Em produção
   * quem passa as opções de formato é o `main.ts`: a escolha do formato é de
   * infraestrutura, e `presentation/` não importa `infrastructure/`.
   */
  logger?: FastifyServerOptions['logger']
}

export async function buildServer(
  deps: AppDependencies,
  { logger = true }: BuildServerOptions = {}
) {
  const app = Fastify({
    logger,
    ajv: {
      customOptions: {
        /**
         * O default do Fastify é coagir tipos. Para um endpoint que recebe JSON
         * de sistema terceiro isso custa mais do que entrega:
         *
         * - `null` num `anyOf: [string, null]` é convertido para `''`, apagando a
         *   diferença entre "desativado em data X" e `Desativacao: null`, e entre
         *   preço de SKU e preço de artigo (`Sku: null`);
         * - `"79.90"` passaria como número, escondendo bug de serialização do
         *   cliente até a integração chegar ao core com dado torto.
         *
         * Sem coerção, contrato violado vira 400 na borda — que é o lugar certo.
         */
        coerceTypes: false,
      },
    },
  })

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'POC Workflow de Integração',
        description:
          'Ingestão de artigos/SKUs e tabelas de preço, orquestrada com Inngest.',
        version: process.env.npm_package_version ?? '1.0.0',
      },
      tags: [
        { name: 'health', description: 'Liveness e readiness' },
        {
          name: 'integracoes',
          description: 'Ingestão de payloads para os workflows de integração',
        },
        {
          name: 'vendas',
          description:
            'Venda do PDV e o retorno do autorizador fiscal que a destrava',
        },
        { name: 'products', description: 'Domínio de exemplo do template' },
      ],
    },
    // Sem isto o plugin nomeia os components como def-0, def-1...
    refResolver: {
      buildLocalReference: (json, _baseUri, _fragment, i) =>
        typeof json.$id === 'string' ? json.$id : `def-${i}`,
    },
  })

  await app.register(fastifySwaggerUi, { routePrefix: '/docs' })

  for (const schema of [
    ...sharedSchemas,
    ...integracaoSharedSchemas,
    ...vendaSharedSchemas,
  ]) {
    app.addSchema(schema)
  }

  app.setErrorHandler((error, request, reply) => {
    const mapped = mapDomainError(error) ?? mapClientError(error)
    if (mapped) {
      return reply.status(mapped.statusCode).send(mapped.body)
    }

    deps.logger.error('Unhandled error', { url: request.url, err: String(error) })
    const fallback = internalError()
    return reply.status(fallback.statusCode).send(fallback.body)
  })

  const productController = new ProductController(
    deps.listProducts,
    deps.getProduct
  )
  const integracaoController = new IntegracaoController(
    deps.enfileirarProdutos,
    deps.enfileirarPrecos
  )
  const vendaController = new VendaController(
    deps.enfileirarVenda,
    deps.registrarRetornoFiscal
  )
  const healthController = new HealthController(deps.verificarProntidao)

  await app.register(healthRoutes(healthController))
  await app.register(productRoutes(productController), { prefix: '/products' })
  await app.register(integracaoRoutes(integracaoController), {
    prefix: '/integracoes',
  })
  await app.register(vendaRoutes(vendaController), {
    prefix: '/integracoes',
  })

  // Rota explícita em vez do `fastifyPlugin`: a URL fica visível ao lado das
  // outras, e é o caminho que o servidor do Inngest usa para sincronizar (PUT) e
  // executar passos (POST). Em v4, `signingKey`/`baseUrl`/`logger` são opções do
  // **cliente**, não daqui — passá-las para `serve()` não tem efeito.
  app.route({
    method: ['GET', 'POST', 'PUT'],
    url: deps.inngest.servePath,
    handler: serve({
      client: deps.inngest.client,
      functions: deps.inngest.functions,
    }),
    // Fora do OpenAPI: não é contrato público, é canal do motor.
    schema: { hide: true },
  })

  return app
}
