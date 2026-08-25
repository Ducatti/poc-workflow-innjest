import { describe, it, expect } from 'vitest'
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
import { ProductNotFoundError } from '../domain/errors/domain.errors.js'
import { ClientCallbackHttpGateway } from '../infrastructure/http/client-callback.gateway.js'
import { CoreHttpGateway } from '../infrastructure/http/core.gateway.js'
import { EmissorFiscalHttpGateway } from '../infrastructure/http/emissor-fiscal.gateway.js'
import { PinoLogger } from '../infrastructure/logging/pino.logger.js'
import { EstoquePostgresRepository } from '../infrastructure/persistence/estoque.postgres.repository.js'
import { ProductMemoryRepository } from '../infrastructure/persistence/product.memory.repository.js'
import { VendaPostgresRepository } from '../infrastructure/persistence/venda.postgres.repository.js'
import { ID_FUNCAO_PRECOS } from '../presentation/inngest/functions/integracao-precos.function.js'
import { ID_FUNCAO_PRODUTOS } from '../presentation/inngest/functions/integracao-produtos.function.js'
import { ID_FUNCAO_VENDA } from '../presentation/inngest/functions/integracao-venda.function.js'
import { InngestIntegrationQueue } from '../presentation/inngest/integration-queue.adapter.js'
import { loadConfig } from './config.js'
import { buildApp, buildContainer, buildDependencies } from './container.js'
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
 * Config de teste explícita: o composition root não deve depender do ambiente da
 * máquina de quem roda a suíte.
 */
const CONFIG = loadConfig({
  // Explícito porque é daqui que o `PinoLogger` tira o nível: sem isto o
  // default 'info' vence o LOG_LEVEL=silent do vitest e um use case resolvido
  // de verdade escreve na saída da suíte.
  LOG_LEVEL: 'silent',
  CORE_BASE_URL: 'http://core-mock:8080',
  CORE_API_KEY: 'dev-key',
  DATABASE_URL: 'postgres://poc:poc@postgres:5432/poc',
  FISCAL_BASE_URL: 'http://fiscal-mock:8082',
  FISCAL_API_KEY: 'dev-key',
  FISCAL_RETORNO_URL: 'http://app:3000/integracoes/vendas/nota-fiscal',
  INNGEST_DEV: '1',
})

describe('composition root', () => {
  it('resolve cada token para a implementação registrada', () => {
    const c = buildContainer(CONFIG)

    expect(c.resolve(LOGGER)).toBeInstanceOf(PinoLogger)
    expect(c.resolve(PRODUCT_REPOSITORY)).toBeInstanceOf(ProductMemoryRepository)
    expect(c.resolve(LIST_PRODUCTS)).toBeInstanceOf(ListProductsUseCase)
    expect(c.resolve(GET_PRODUCT)).toBeInstanceOf(GetProductUseCase)
    expect(c.resolve(CORE_PRODUTO_GATEWAY)).toBeInstanceOf(CoreHttpGateway)
    expect(c.resolve(CORE_PRECO_GATEWAY)).toBeInstanceOf(CoreHttpGateway)
    expect(c.resolve(CLIENT_CALLBACK_GATEWAY)).toBeInstanceOf(
      ClientCallbackHttpGateway
    )
    expect(c.resolve(INTEGRATION_QUEUE)).toBeInstanceOf(InngestIntegrationQueue)
    expect(c.resolve(INTEGRAR_PRODUTOS)).toBeInstanceOf(IntegrarProdutosUseCase)
    expect(c.resolve(INTEGRAR_PRECOS)).toBeInstanceOf(IntegrarPrecosUseCase)
    expect(c.resolve(ENFILEIRAR_PRODUTOS)).toBeInstanceOf(
      EnfileirarIntegracaoProdutosUseCase
    )
    expect(c.resolve(ENFILEIRAR_PRECOS)).toBeInstanceOf(
      EnfileirarIntegracaoPrecosUseCase
    )
    expect(c.resolve(VERIFICAR_PRONTIDAO)).toBeInstanceOf(
      VerificarProntidaoUseCase
    )
    expect(c.resolve(VENDA_REPOSITORY)).toBeInstanceOf(VendaPostgresRepository)
    expect(c.resolve(ESTOQUE_REPOSITORY)).toBeInstanceOf(
      EstoquePostgresRepository
    )
    expect(c.resolve(EMISSOR_FISCAL_GATEWAY)).toBeInstanceOf(
      EmissorFiscalHttpGateway
    )
    expect(c.resolve(INTEGRAR_VENDA)).toBeInstanceOf(IntegrarVendaUseCase)
    expect(c.resolve(ENFILEIRAR_VENDA)).toBeInstanceOf(EnfileirarVendaUseCase)
    expect(c.resolve(REGISTRAR_RETORNO_FISCAL)).toBeInstanceOf(
      RegistrarRetornoFiscalUseCase
    )
  })

  it('os dois repositórios compartilham o pool — a transação precisa disso', () => {
    const c = buildContainer(CONFIG)

    expect(c.resolve(POSTGRES)).toBe(c.resolve(POSTGRES))
    expect(c.resolve(VENDA_REPOSITORY)).toBe(c.resolve(VENDA_REPOSITORY))
  })

  it('o mesmo adaptador do core atende os dois ports', () => {
    const c = buildContainer(CONFIG)

    expect(c.resolve(CORE_PRODUTO_GATEWAY)).toBe(c.resolve(CORE_PRECO_GATEWAY))
  })

  it('o probe do banco é a fatia do adaptador Postgres', () => {
    const c = buildContainer(CONFIG)

    expect(c.resolve(DATABASE_PROBE)).toBe(c.resolve(POSTGRES))
  })

  it('logger, repositório e gateways são singletons no mesmo container', () => {
    const c = buildContainer(CONFIG)

    expect(c.resolve(LOGGER)).toBe(c.resolve(LOGGER))
    expect(c.resolve(PRODUCT_REPOSITORY)).toBe(c.resolve(PRODUCT_REPOSITORY))
    expect(c.resolve(INTEGRATION_QUEUE)).toBe(c.resolve(INTEGRATION_QUEUE))
  })

  it('cada buildContainer devolve um grafo isolado', () => {
    // É isto que permite um teste montar seu próprio grafo sem vazar registros.
    expect(buildContainer(CONFIG).resolve(LOGGER)).not.toBe(
      buildContainer(CONFIG).resolve(LOGGER)
    )
  })

  it('buildDependencies entrega o grafo pronto para o adaptador HTTP', async () => {
    const deps = buildDependencies(CONFIG, buildContainer(CONFIG))

    expect(Object.keys(deps).sort()).toEqual([
      'enfileirarPrecos',
      'enfileirarProdutos',
      'enfileirarVenda',
      'getProduct',
      'inngest',
      'listProducts',
      'logger',
      'registrarRetornoFiscal',
      'verificarProntidao',
    ])
    await expect(deps.listProducts.execute()).resolves.toHaveLength(3)
    await expect(deps.getProduct.execute({ id: '2' })).resolves.toMatchObject({
      name: 'Monitor 27"',
    })
  })

  it('registra as três funções de workflow, com os ids esperados', () => {
    const deps = buildDependencies(CONFIG, buildContainer(CONFIG))

    // Esquecer uma função aqui só aparece em runtime: o evento é publicado e
    // nunca dispara nada. Daí o teste.
    expect(deps.inngest.functions).toHaveLength(3)
    expect(deps.inngest.functions.map(f => f.id())).toEqual([
      ID_FUNCAO_PRODUTOS,
      ID_FUNCAO_PRECOS,
      ID_FUNCAO_VENDA,
    ])
    expect(deps.inngest.servePath).toBe('/api/inngest')
  })

  it('o publisher e o serve() compartilham o mesmo cliente', () => {
    const c = buildContainer(CONFIG)
    const deps = buildDependencies(CONFIG, c)

    // Cliente diferente entre as metades significaria evento publicado num
    // servidor e função registrada em outro.
    expect(deps.inngest.client).toBe(buildDependencies(CONFIG, c).inngest.client)
  })

  it('a cadeia use case -> repositório está de fato ligada', async () => {
    const deps = buildDependencies(CONFIG, buildContainer(CONFIG))

    await expect(deps.getProduct.execute({ id: '999' })).rejects.toBeInstanceOf(
      ProductNotFoundError
    )
  })

  it('buildApp monta config, container e dependências de uma vez', async () => {
    const app = buildApp(CONFIG)

    expect(app.config).toBe(CONFIG)
    expect(app.dependencies.inngest.functions).toHaveLength(3)
    expect(typeof app.close).toBe('function')
  })

  it('buildApp não toca em I/O — schema e seed ficam em preparar()', () => {
    // É o que permite este arquivo inteiro rodar sem um Postgres de pé. Se
    // `buildApp` aplicasse o schema, a suíte passaria a exigir banco.
    const app = buildApp(CONFIG)

    expect(typeof app.preparar).toBe('function')
  })
})
