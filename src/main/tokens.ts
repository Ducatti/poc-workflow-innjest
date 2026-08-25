import type { InjectionToken } from 'tsyringe'
import type { ClientCallbackGateway } from '../application/ports/client-callback.gateway.js'
import type { CorePrecoGateway } from '../application/ports/core-preco.gateway.js'
import type { CoreProdutoGateway } from '../application/ports/core-produto.gateway.js'
import type { DatabaseProbe } from '../application/ports/database-probe.js'
import type { EmissorFiscalGateway } from '../application/ports/emissor-fiscal.gateway.js'
import type { EstoqueRepository } from '../application/ports/estoque.repository.js'
import type { IntegrationQueue } from '../application/ports/integration-queue.js'
import type { Logger } from '../application/ports/logger.js'
import type { ProductRepository } from '../application/ports/product.repository.js'
import type { VendaRepository } from '../application/ports/venda.repository.js'
import type { EnfileirarIntegracaoPrecosUseCase } from '../application/use-cases/enfileirar-integracao-precos.usecase.js'
import type { EnfileirarIntegracaoProdutosUseCase } from '../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import type { EnfileirarVendaUseCase } from '../application/use-cases/enfileirar-venda.usecase.js'
import type { GetProductUseCase } from '../application/use-cases/get-product.usecase.js'
import type { IntegrarPrecosUseCase } from '../application/use-cases/integrar-precos.usecase.js'
import type { IntegrarProdutosUseCase } from '../application/use-cases/integrar-produtos.usecase.js'
import type { IntegrarVendaUseCase } from '../application/use-cases/integrar-venda.usecase.js'
import type { ListProductsUseCase } from '../application/use-cases/list-products.usecase.js'
import type { RegistrarRetornoFiscalUseCase } from '../application/use-cases/registrar-retorno-fiscal.usecase.js'
import type { VerificarProntidaoUseCase } from '../application/use-cases/verificar-prontidao.usecase.js'
import type { PostgresAdapter } from '../infrastructure/persistence/postgres.pool.js'

/**
 * Tokens moram no composition root, não em `types/`: são um detalhe de
 * montagem. É a única camada com permissão para importar de todas as outras.
 */
export const LOGGER: InjectionToken<Logger> = Symbol('Logger')

export const PRODUCT_REPOSITORY: InjectionToken<ProductRepository> =
  Symbol('ProductRepository')

export const LIST_PRODUCTS: InjectionToken<ListProductsUseCase> =
  Symbol('ListProductsUseCase')

export const GET_PRODUCT: InjectionToken<GetProductUseCase> =
  Symbol('GetProductUseCase')

// ─── Integração ──────────────────────────────────────────────────────────────

export const CORE_PRODUTO_GATEWAY: InjectionToken<CoreProdutoGateway> =
  Symbol('CoreProdutoGateway')

export const CORE_PRECO_GATEWAY: InjectionToken<CorePrecoGateway> =
  Symbol('CorePrecoGateway')

export const CLIENT_CALLBACK_GATEWAY: InjectionToken<ClientCallbackGateway> =
  Symbol('ClientCallbackGateway')

export const INTEGRATION_QUEUE: InjectionToken<IntegrationQueue> =
  Symbol('IntegrationQueue')

/** O adaptador completo; `DATABASE_PROBE` é a fatia que a aplicação enxerga. */
export const POSTGRES: InjectionToken<PostgresAdapter> = Symbol('PostgresAdapter')

export const DATABASE_PROBE: InjectionToken<DatabaseProbe> =
  Symbol('DatabaseProbe')

export const INTEGRAR_PRODUTOS: InjectionToken<IntegrarProdutosUseCase> =
  Symbol('IntegrarProdutosUseCase')

export const INTEGRAR_PRECOS: InjectionToken<IntegrarPrecosUseCase> =
  Symbol('IntegrarPrecosUseCase')

export const ENFILEIRAR_PRODUTOS: InjectionToken<EnfileirarIntegracaoProdutosUseCase> =
  Symbol('EnfileirarIntegracaoProdutosUseCase')

export const ENFILEIRAR_PRECOS: InjectionToken<EnfileirarIntegracaoPrecosUseCase> =
  Symbol('EnfileirarIntegracaoPrecosUseCase')

export const VERIFICAR_PRONTIDAO: InjectionToken<VerificarProntidaoUseCase> =
  Symbol('VerificarProntidaoUseCase')

// ─── Venda (spec 002) ────────────────────────────────────────────────────────

export const VENDA_REPOSITORY: InjectionToken<VendaRepository> =
  Symbol('VendaRepository')

export const ESTOQUE_REPOSITORY: InjectionToken<EstoqueRepository> =
  Symbol('EstoqueRepository')

export const EMISSOR_FISCAL_GATEWAY: InjectionToken<EmissorFiscalGateway> =
  Symbol('EmissorFiscalGateway')

export const INTEGRAR_VENDA: InjectionToken<IntegrarVendaUseCase> =
  Symbol('IntegrarVendaUseCase')

export const ENFILEIRAR_VENDA: InjectionToken<EnfileirarVendaUseCase> =
  Symbol('EnfileirarVendaUseCase')

export const REGISTRAR_RETORNO_FISCAL: InjectionToken<RegistrarRetornoFiscalUseCase> =
  Symbol('RegistrarRetornoFiscalUseCase')
