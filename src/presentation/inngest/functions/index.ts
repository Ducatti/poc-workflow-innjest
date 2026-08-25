import type { Inngest } from 'inngest'
import type { Logger } from '../../../application/ports/logger.js'
import type { IntegrarPrecosUseCase } from '../../../application/use-cases/integrar-precos.usecase.js'
import type { IntegrarProdutosUseCase } from '../../../application/use-cases/integrar-produtos.usecase.js'
import type { IntegrarVendaUseCase } from '../../../application/use-cases/integrar-venda.usecase.js'
import { integracaoPrecosFunction } from './integracao-precos.function.js'
import { integracaoProdutosFunction } from './integracao-produtos.function.js'
import { integracaoVendaFunction } from './integracao-venda.function.js'

export interface InngestFunctionsDeps {
  client: Inngest
  integrarProdutos: IntegrarProdutosUseCase
  integrarPrecos: IntegrarPrecosUseCase
  integrarVenda: IntegrarVendaUseCase
  logger: Logger
}

/**
 * Todas as funções do app, para o `serve()`.
 *
 * Nada aqui descobre função sozinho: é lista explícita, montada pelo composition
 * root. Uma função nova que não entre nesta lista simplesmente não é registrada no
 * Inngest — e o sintoma é um evento publicado que nunca dispara nada.
 */
export function buildInngestFunctions(deps: InngestFunctionsDeps) {
  return [
    integracaoProdutosFunction({
      client: deps.client,
      integrarProdutos: deps.integrarProdutos,
      logger: deps.logger,
    }),
    integracaoPrecosFunction({
      client: deps.client,
      integrarPrecos: deps.integrarPrecos,
      logger: deps.logger,
    }),
    integracaoVendaFunction({
      client: deps.client,
      integrarVenda: deps.integrarVenda,
      logger: deps.logger,
    }),
  ]
}

export type InngestFunctions = ReturnType<typeof buildInngestFunctions>
