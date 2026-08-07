import type { Preco } from '../../domain/entities/preco.js'

/** Port: integração de tabela de preços no core. Ver a nota em core-produto.gateway.ts. */
export interface CorePrecoGateway {
  integrarPreco(preco: Preco): Promise<void>
}
