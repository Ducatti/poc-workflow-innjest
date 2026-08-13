import 'reflect-metadata' // exigido pelo tsyringe mesmo sem decorators; só aqui
import {
  container,
  instanceCachingFactory,
  type DependencyContainer,
  type InjectionToken,
} from 'tsyringe'
import { EnfileirarIntegracaoPrecosUseCase } from '../application/use-cases/enfileirar-integracao-precos.usecase.js'
import { EnfileirarIntegracaoProdutosUseCase } from '../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import { EnfileirarVendaUseCase } from '../application/use-cases/enfileirar-venda.usecase.js'
import { GetProductUseCase } from '../application/use-cases/get-product.usecase.js'
import { IntegrarPrecosUseCase } from '../application/use-cases/integrar-precos.usecase.js'
import { IntegrarProdutosUseCase } from '../application/use-cases/integrar-produtos.usecase.js'
import { IntegrarVendaUseCase } from '../application/use-cases/integrar-venda.usecase.js'
import { ListProductsUseCase } from '../application/use-cases/list-products.usecase.js'
import { RegistrarRetornoFiscalUseCase } from '../application/use-cases/registrar-retorno-fiscal.usecase.js'
import { VerificarProntidaoUseCase } from '../application/use-cases/verificar-prontidao.usecase.js'
import { ClientCallbackHttpGateway } from '../infrastructure/http/client-callback.gateway.js'
import { CoreHttpGateway } from '../infrastructure/http/core.gateway.js'
import { EmissorFiscalHttpGateway } from '../infrastructure/http/emissor-fiscal.gateway.js'
import { PinoLogger } from '../infrastructure/logging/pino.logger.js'
import { EstoquePostgresRepository } from '../infrastructure/persistence/estoque.postgres.repository.js'
import { createPostgresAdapter } from '../infrastructure/persistence/postgres.pool.js'
import { ProductMemoryRepository } from '../infrastructure/persistence/product.memory.repository.js'
import {
  aplicarSchema,
  semearEstoque,
} from '../infrastructure/persistence/schema.js'
import { VendaPostgresRepository } from '../infrastructure/persistence/venda.postgres.repository.js'
import type { AppDependencies } from '../presentation/http/server.js'
import {
  createInngestClient,
  type InngestClient,
} from '../presentation/inngest/client.js'
import { buildInngestFunctions } from '../presentation/inngest/functions/index.js'
import { InngestIntegrationQueue } from '../presentation/inngest/integration-queue.adapter.js'
import { loadConfig, type AppConfig } from './config.js'
import {
  CLIENT_CALLBACK_GATEWAY,
  CORE_PRECO_GATEWAY,
  CORE_PRODUTO_GATEWAY,
  DATABASE_PROBE,
  EMISSOR_FISCAL_GATEWAY,
  ENFILEIRAR_PRECOS,
  ENFILEIRAR_PRODUTOS,
  ENFILEIRAR_VENDA,
  ESTOQUE_REPOSITORY,
  GET_PRODUCT,
  INTEGRAR_PRECOS,
  INTEGRAR_PRODUTOS,
  INTEGRAR_VENDA,
  INTEGRATION_QUEUE,
  LIST_PRODUCTS,
  LOGGER,
  POSTGRES,
  PRODUCT_REPOSITORY,
  REGISTRAR_RETORNO_FISCAL,
  VENDA_REPOSITORY,
  VERIFICAR_PRONTIDAO,
} from './tokens.js'

/**
 * Token privado: o cliente do Inngest não implementa port de ninguém — é detalhe
 * de montagem, e fica aqui em vez de em `tokens.ts` para nenhuma outra camada
 * sequer conseguir pedi-lo.
 */
const INNGEST_CLIENT: InjectionToken<InngestClient> = Symbol('InngestClient')

/**
 * Composition root: o único lugar que conhece implementações concretas.
 *
 * O wiring é explícito (useFactory) em vez de decorators, para que domínio e
 * aplicação não importem tsyringe. O efeito colateral é bem-vindo: sem
 * decorators, o projeto dispensa `emitDecoratorMetadata` e o transformador
 * extra nos testes.
 *
 * Cada chamada devolve um container filho novo, então um teste pode montar um
 * grafo isolado sem vazar registros para os outros.
 *
 * É aqui — e só aqui — que os dois adaptadores de entrada se encontram: o mesmo
 * cliente do Inngest serve o publisher (`InngestIntegrationQueue`, usado pelas
 * rotas de ingestão) e o `serve()` (registrado pelo servidor HTTP).
 */
export function buildContainer(config: AppConfig): DependencyContainer {
  const c = container.createChildContainer()

  c.register(LOGGER, {
    useFactory: instanceCachingFactory(() => new PinoLogger(config.logLevel)),
  })

  c.register(PRODUCT_REPOSITORY, {
    useFactory: instanceCachingFactory(() => new ProductMemoryRepository()),
  })

  c.register(LIST_PRODUCTS, {
    useFactory: dc =>
      new ListProductsUseCase(dc.resolve(PRODUCT_REPOSITORY), dc.resolve(LOGGER)),
  })

  c.register(GET_PRODUCT, {
    useFactory: dc =>
      new GetProductUseCase(dc.resolve(PRODUCT_REPOSITORY), dc.resolve(LOGGER)),
  })

  // ─── Adaptadores de saída ──────────────────────────────────────────────────

  // Um adaptador, dois ports: a divisão em CoreProduto/CorePreco é do consumidor.
  const coreGateway = instanceCachingFactory(
    (dc: DependencyContainer) =>
      new CoreHttpGateway(config.core, dc.resolve(LOGGER))
  )
  c.register(CORE_PRODUTO_GATEWAY, { useFactory: coreGateway })
  c.register(CORE_PRECO_GATEWAY, { useFactory: coreGateway })

  c.register(CLIENT_CALLBACK_GATEWAY, {
    useFactory: instanceCachingFactory(
      dc => new ClientCallbackHttpGateway(config.callback, dc.resolve(LOGGER))
    ),
  })

  c.register(EMISSOR_FISCAL_GATEWAY, {
    useFactory: instanceCachingFactory(
      dc =>
        new EmissorFiscalHttpGateway(config.emissorFiscal, dc.resolve(LOGGER))
    ),
  })

  c.register(POSTGRES, {
    useFactory: instanceCachingFactory(dc =>
      createPostgresAdapter(config.database, dc.resolve(LOGGER))
    ),
  })
  c.register(DATABASE_PROBE, { useFactory: dc => dc.resolve(POSTGRES) })

  // Um pool, dois repositórios: a divisão em venda/estoque é do consumidor, e a
  // transação da baixa precisa do mesmo `Banco` que gravou a venda.
  c.register(VENDA_REPOSITORY, {
    useFactory: instanceCachingFactory(
      dc => new VendaPostgresRepository(dc.resolve(POSTGRES))
    ),
  })

  c.register(ESTOQUE_REPOSITORY, {
    useFactory: instanceCachingFactory(
      dc => new EstoquePostgresRepository(dc.resolve(POSTGRES))
    ),
  })

  // ─── Adaptador Inngest ────────────────────────────────────────────────────

  c.register(INNGEST_CLIENT, {
    useFactory: instanceCachingFactory(dc =>
      createInngestClient(config.inngest, dc.resolve(LOGGER))
    ),
  })

  c.register(INTEGRATION_QUEUE, {
    useFactory: instanceCachingFactory(
      dc => new InngestIntegrationQueue(dc.resolve(INNGEST_CLIENT))
    ),
  })

  // ─── Use cases de integração ──────────────────────────────────────────────

  c.register(INTEGRAR_PRODUTOS, {
    useFactory: dc =>
      new IntegrarProdutosUseCase(
        dc.resolve(CORE_PRODUTO_GATEWAY),
        dc.resolve(CLIENT_CALLBACK_GATEWAY),
        dc.resolve(LOGGER)
      ),
  })

  c.register(INTEGRAR_PRECOS, {
    useFactory: dc =>
      new IntegrarPrecosUseCase(
        dc.resolve(CORE_PRECO_GATEWAY),
        dc.resolve(CLIENT_CALLBACK_GATEWAY),
        dc.resolve(LOGGER)
      ),
  })

  c.register(ENFILEIRAR_PRODUTOS, {
    useFactory: dc =>
      new EnfileirarIntegracaoProdutosUseCase(
        dc.resolve(INTEGRATION_QUEUE),
        dc.resolve(LOGGER)
      ),
  })

  c.register(ENFILEIRAR_PRECOS, {
    useFactory: dc =>
      new EnfileirarIntegracaoPrecosUseCase(
        dc.resolve(INTEGRATION_QUEUE),
        dc.resolve(LOGGER)
      ),
  })

  c.register(INTEGRAR_VENDA, {
    useFactory: dc =>
      new IntegrarVendaUseCase(
        dc.resolve(VENDA_REPOSITORY),
        dc.resolve(ESTOQUE_REPOSITORY),
        dc.resolve(EMISSOR_FISCAL_GATEWAY),
        dc.resolve(CLIENT_CALLBACK_GATEWAY),
        dc.resolve(LOGGER),
        () => new Date(),
        config.venda.prazoNotaFiscal
      ),
  })

  c.register(ENFILEIRAR_VENDA, {
    useFactory: dc =>
      new EnfileirarVendaUseCase(
        dc.resolve(INTEGRATION_QUEUE),
        dc.resolve(LOGGER)
      ),
  })

  c.register(REGISTRAR_RETORNO_FISCAL, {
    useFactory: dc =>
      new RegistrarRetornoFiscalUseCase(
        dc.resolve(INTEGRATION_QUEUE),
        dc.resolve(LOGGER)
      ),
  })

  c.register(VERIFICAR_PRONTIDAO, {
    useFactory: dc =>
      new VerificarProntidaoUseCase(
        dc.resolve(DATABASE_PROBE),
        dc.resolve(LOGGER)
      ),
  })

  return c
}

/** Resolve o grafo uma vez; daqui pra frente tudo é passado por parâmetro. */
export function buildDependencies(
  config: AppConfig,
  c: DependencyContainer
): AppDependencies {
  const logger = c.resolve(LOGGER)
  const client = c.resolve(INNGEST_CLIENT)

  return {
    logger,
    listProducts: c.resolve(LIST_PRODUCTS),
    getProduct: c.resolve(GET_PRODUCT),
    enfileirarProdutos: c.resolve(ENFILEIRAR_PRODUTOS),
    enfileirarPrecos: c.resolve(ENFILEIRAR_PRECOS),
    enfileirarVenda: c.resolve(ENFILEIRAR_VENDA),
    registrarRetornoFiscal: c.resolve(REGISTRAR_RETORNO_FISCAL),
    verificarProntidao: c.resolve(VERIFICAR_PRONTIDAO),
    inngest: {
      client,
      // Lista explícita: nada descobre função sozinho. Função nova que não entre
      // em buildInngestFunctions simplesmente não é registrada no Inngest.
      functions: buildInngestFunctions({
        client,
        integrarProdutos: c.resolve(INTEGRAR_PRODUTOS),
        integrarPrecos: c.resolve(INTEGRAR_PRECOS),
        integrarVenda: c.resolve(INTEGRAR_VENDA),
        logger,
      }),
      servePath: config.inngest.servePath,
    },
  }
}

export interface App {
  config: AppConfig
  container: DependencyContainer
  dependencies: AppDependencies
  /**
   * Efeitos de boot que tocam em dependência externa: schema e estoque inicial.
   *
   * Separado de `buildApp` de propósito. Montar o grafo é síncrono e sem I/O —
   * é o que permite ao teste do composition root resolver todos os tokens sem
   * um Postgres de pé. Quem chama `preparar()` é o `main.ts`.
   */
  preparar(): Promise<void>
  /** Fecha o que precisa ser fechado no shutdown. */
  close(): Promise<void>
}

/** Ponto único de montagem, usado por `main.ts`. */
export function buildApp(config: AppConfig = loadConfig()): App {
  const c = buildContainer(config)

  return {
    config,
    container: c,
    dependencies: buildDependencies(config, c),
    preparar: async () => {
      const banco = c.resolve(POSTGRES)
      const logger = c.resolve(LOGGER)

      await aplicarSchema(banco, logger)
      await semearEstoque(banco, config.database.sementeEstoque, logger)
    },
    close: async () => {
      await c.resolve(POSTGRES).close()
    },
  }
}
